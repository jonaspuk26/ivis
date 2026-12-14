'use strict';
/**
 * IVIS – įmonės IT inventoriaus valdymo sistemos prototipas.
 *
 * Paleidimas:  node server.js      ->  http://127.0.0.1:8000
 * Reikia Node.js 22.13+ (įmontuotas node:sqlite). Jokių išorinių paketų.
 * Duomenys: data/ivis.db (SQLite). Schema: db/schema.sql (pagal D3 duomenų bazės modelį).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./src/config');
const db = require('./src/db');
const U = require('./src/util');
const { ROUTES } = require('./src/routes');
const { sessionUser } = require('./src/domain');
const { processOutbox, hasDueMail } = require('./src/mail');
const { seedIfEmpty } = require('./src/seed');

const { ApiError, Reply, fail } = U;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

// ---------------------------------------------------------------- HTTP sluoksnis
function dispatch(method, pathname, query, body, token) {
  let match = null;
  let pathMatched = false;
  for (const r of ROUTES) {
    const m = r.rx.exec(pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method === method) {
      match = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
      break;
    }
  }
  if (!match) fail(pathMatched ? 405 : 404, pathMatched ? 'Metodas neleidžiamas.' : 'Nerasta.');
  let user = null;
  try {
    return db.tx(() => {
      if (match.r.auth) user = sessionUser(token);
      const res = match.r.fn({ user, params: match.params, body, query, token });
      return res instanceof Reply ? res : new Reply(200, res);
    });
  } catch (e) {
    // Nesėkmingi keitimo bandymai ir draudimai įrašomi į auditą (PF04). Atliekama po atšaukimo.
    if (e instanceof ApiError && e.status !== 401 && (method !== 'GET' || e.status === 403)) {
      try {
        db.tx(() => db.audit(`${method} ${pathname}`, { user, result: 'ATMESTA', details: e.message }));
      } catch (_) { /* audito klaida neturi slėpti pagrindinės klaidos */ }
    }
    throw e;
  }
}

function readToken(req) {
  const raw = req.headers.cookie || '';
  const part = raw.split(';').map(s => s.trim()).find(s => s.startsWith(C.COOKIE + '='));
  return part ? part.slice(C.COOKIE.length + 1) : null;
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 1e6) { reject(new ApiError(413, 'Užklausa per didelė.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function sendReply(res, reply) {
  const headers = {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': C.CSP, ...reply.headers,
  };
  let buf;
  if (reply.raw) {
    headers['Content-Type'] = reply.ctype;
    if (reply.filename) headers['Content-Disposition'] = `attachment; filename="${reply.filename}"`;
    buf = reply.raw;
  } else {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    buf = Buffer.from(JSON.stringify(reply.body ?? {}), 'utf8');
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(reply.status, headers);
  res.end(buf);
}
function serveStatic(pathname, res) {
  let rel;
  try { rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, ''); }
  catch { return sendReply(res, new Reply(400, { error: 'Neteisingas adresas.' })); }
  const file = path.resolve(C.PUBLIC_DIR, rel);
  if (!file.startsWith(C.PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return sendReply(res, new Reply(404, { error: 'Nerasta.' }));
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': C.CSP,
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') return sendReply(res, new Reply(405, { error: 'Metodas neleidžiamas.' }));
      return serveStatic(url.pathname, res);
    }
    const raw = await readBody(req);
    let body = {};
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { throw new ApiError(400, 'Neteisingas JSON formatas.'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Neteisingas užklausos turinys.');
    }
    const query = Object.fromEntries(url.searchParams.entries());
    const reply = dispatch(req.method, url.pathname, query, body, readToken(req));
    sendReply(res, reply);
  } catch (e) {
    if (e instanceof ApiError) return sendReply(res, new Reply(e.status, { error: e.message }));
    console.error(e);
    sendReply(res, new Reply(500, { error: 'Įvyko vidinė klaida. Pranešimas įrašytas į žurnalą.' }));
  }
});

// ---------------------------------------------------------------- paleidimas
function start() {
  db.open();
  if (seedIfEmpty()) console.log(`Sukurta nauja duomenų bazė su demo duomenimis: ${C.DB_FILE}`);
  if (!C.NO_WORKER) {
    setInterval(() => {
      try {
        if (hasDueMail()) db.tx(() => processOutbox(false));
      } catch (e) { console.error(e); }
    }, 3000);
  }
  server.listen(C.PORT, C.HOST, () => {
    console.log(`IVIS veikia: ${C.BASE_URL}`);
    console.log('Demo paskyros: admin, direktorius, vadovas, atsakingas, finansai, darbuotojas1, darbuotojas2');
    console.log('Slaptažodis demo paskyroms: demo1234');
  });
}

if (require.main === module) start();

module.exports = { server };
