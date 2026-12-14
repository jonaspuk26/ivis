'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');

function startServer(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivis-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, IVIS_PORT: String(port), IVIS_HOST: '127.0.0.1', IVIS_NO_WORKER: '1',
      IVIS_DB: path.join(dir, 'ivis.db'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Serveris nepasileido')), 15000);
    child.stdout.on('data', d => {
      if (String(d).includes('IVIS veikia')) {
        clearTimeout(timer);
        resolve({
          base, dir, dataFile: path.join(dir, 'data.json'),
          stop() {
            child.kill();
            try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows gali laikyti failą */ }
          },
        });
      }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error('Serveris išsijungė, kodas ' + code)); });
  });
}

function client(base) {
  let cookie = '';
  return async (method, url, body) => {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
}

async function login(base, username, password = 'demo1234') {
  const c = client(base);
  const r = await c('POST', '/api/login', { username, password });
  assert.equal(r.status, 200, `prisijungimas ${username}`);
  return c;
}

test('prisijungimas, sesija ir teisės', async () => {
  const s = await startServer();
  try {
    const bad = await client(s.base)('POST', '/api/login', { username: 'admin', password: 'neteisingas' });
    assert.equal(bad.status, 401);

    const noSession = await client(s.base)('GET', '/api/me');
    assert.equal(noSession.status, 401);

    const emp1 = await login(s.base, 'darbuotojas1');
    assert.equal((await emp1('GET', '/api/admin/users')).status, 403, 'darbuotojas negali valdyti vartotojų');
    assert.equal((await emp1('GET', '/api/requests')).status, 403, 'darbuotojas negali matyti užklausų');
    const me = await emp1('GET', '/api/me');
    assert.equal(me.data.user.role, 'darbuotojas');

    const admin = await login(s.base, 'admin');
    assert.equal((await admin('GET', '/api/items')).status, 403, 'administratorius neturi prieigos prie inventoriaus');
    assert.equal((await admin('GET', '/api/admin/users')).status, 200);
  } finally {
    s.stop();
  }
});

test('pilnas perdavimo ir grąžinimo ciklas (U1, U3, U4, U5, U8)', async () => {
  const s = await startServer();
  try {
    const head = await login(s.base, 'vadovas');
    const resp = await login(s.base, 'atsakingas');
    const emp1 = await login(s.base, 'darbuotojas1');
    const emp2 = await login(s.base, 'darbuotojas2');
    const fin = await login(s.base, 'finansai');
    const admin = await login(s.base, 'admin');

    const users = (await head('GET', '/api/users')).data.items;
    const recipient = users.find(u => u.full_name === 'Darbuotojas Du');
    const cats = (await resp('GET', '/api/categories')).data.items;
    const komp = cats.find(c => c.code === 'KOMP');

    // U1: vadovas sukuria ir pateikia užklausą
    const rq = await head('POST', '/api/requests', { recipient_id: recipient.id, category_id: komp.id,
      reason: 'Naujas darbo įrankis', priority: 'itprastas', submit: 'on' });
    assert.equal(rq.status, 201);
    const rq2 = await head('POST', '/api/requests', { recipient_id: recipient.id, category_id: komp.id,
      reason: 'Antras poreikis', priority: 'itprastas', submit: 'on' });
    assert.equal(rq2.status, 201);

    // U8: atsakingas asmuo patvirtina
    assert.equal((await resp('POST', `/api/requests/${rq.data.id}/approve`)).status, 200);
    assert.equal((await resp('POST', `/api/requests/${rq2.data.id}/approve`)).status, 200);

    // U3: perdavimo aktas su laisvu vienetu
    const free = (await resp('GET', `/api/items?status=LAISVAS&category_id=${komp.id}`)).data.items;
    assert.ok(free.length >= 2, 'demo duomenyse turi būti laisvų nešiojamųjų');
    const item = free[0];
    const act = await resp('POST', `/api/requests/${rq.data.id}/acts`, { item_id: item.id });
    assert.equal(act.status, 201);

    // ND03: tas pats vienetas negali būti rezervuotas dar kartą
    const clash = await resp('POST', `/api/requests/${rq2.data.id}/acts`, { item_id: item.id });
    assert.equal(clash.status, 409);

    // Akto pateikimas ir patvirtinimai
    assert.equal((await resp('POST', `/api/acts/${act.data.id}/send`)).status, 200);
    const c1 = await emp2('POST', `/api/acts/${act.data.id}/confirm`);
    assert.equal(c1.data.completed, false);
    // NJ04: pakartotinis patvirtinimas nesukuria antro įrašo
    await emp2('POST', `/api/acts/${act.data.id}/confirm`);
    const detail = await resp('GET', `/api/acts/${act.data.id}`);
    assert.equal(detail.data.act.confirmations.length, 1);
    assert.equal(detail.data.act.status, 'LAUKIA_PATVIRTINIMO');

    const c2 = await resp('POST', `/api/acts/${act.data.id}/confirm`);
    assert.equal(c2.data.completed, true);

    const after = (await head('GET', `/api/items/${item.id}`)).data;
    assert.equal(after.item.status, 'NAUDOJAMAS');
    assert.equal(after.item.holder_name, 'Darbuotojas Du');
    assert.equal((await resp('GET', `/api/requests/${rq.data.id}`)).data.request.status, 'IVYKDYTA');

    // Darbuotojas mato tik savo inventorių
    const emp1Items = (await emp1('GET', '/api/items')).data.items.map(i => i.asset_code);
    assert.ok(!emp1Items.includes(item.asset_code));
    assert.equal((await emp2('GET', `/api/items/${item.id}`)).status, 200);
    assert.equal((await emp1('GET', `/api/items/${item.id}`)).status, 404);

    // Print forma
    const printed = await emp2('GET', `/api/acts/${act.data.id}/print`);
    assert.equal(printed.status, 200);
    assert.match(printed.data, /Perdavimo-priėmimo aktas/);

    // U5: grąžinimas
    const ret = await emp2('POST', `/api/items/${item.id}/returns`, { reason: 'Nebereikia', desired_date: '2027-01-15' });
    assert.equal(ret.status, 201);
    assert.equal((await emp2('POST', `/api/items/${item.id}/returns`, { reason: 'Dar kartą' })).status, 409);
    const rec = await resp('POST', `/api/returns/${ret.data.id}/receive`, { condition: 'tinkama' });
    assert.equal(rec.status, 200);
    assert.equal((await resp('GET', `/api/items/${item.id}`)).data.item.status, 'LAISVAS');
    // Vadovas laisvų vienetų (be naudotojo) nemato – tik savo padalinio turtą
    assert.equal((await head('GET', `/api/items/${item.id}`)).status, 404);

    // U6: finansų skyrius gauna pranešimą; siuntimas į išvestį
    const flush = await admin('POST', '/api/admin/notifications/flush', { force: true });
    assert.ok(flush.data.issiusta >= 3, `išsiųsta: ${flush.data.issiusta}`);
    const outbox = fs.readFileSync(path.join(s.dir, 'el-pasto-outbox.jsonl'), 'utf8');
    assert.match(outbox, /Turto naudotojo pasikeitimas/);
    assert.match(outbox, /Turto grąžinimas/);

    // Ataskaita: priskirtas turtas dabar – tik demo vienetas INV-00005
    const csv = await fin('GET', '/api/reports/assigned?format=csv');
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.headers.get('content-disposition'), /attachment/);
    assert.ok(csv.data.includes('INV-00005'));
    assert.ok(!csv.data.includes(item.asset_code));

    // Auditas įrašo sėkmingus veiksmus
    const audit = (await admin('GET', '/api/admin/audit?q=UZBAIGTA')).data.items;
    assert.ok(audit.length >= 1);
  } finally {
    s.stop();
  }
});

test('įvesties validacija ir klaidų formatas', async () => {
  const s = await startServer();
  try {
    const resp = await login(s.base, 'atsakingas');
    const cats = (await resp('GET', '/api/categories')).data.items;
    const sups = (await resp('GET', '/api/suppliers')).data.items;
    const komp = cats.find(c => c.code === 'KOMP');
    const bad = await resp('POST', '/api/items', { category_id: komp.id, name: 'X', location: 'Y', count: -3 });
    assert.equal(bad.status, 422);
    assert.ok(bad.data.error);

    const emptyName = await resp('POST', '/api/items', { category_id: komp.id, name: '  ', location: 'Y', count: 1 });
    assert.equal(emptyName.status, 422);

    const ok = await resp('POST', '/api/items', { category_id: komp.id, name: 'Testinis', location: 'Sandėlis', count: 2, serials: 'SN-A, SN-B' });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.ids.length, 2);

    const dup = await resp('POST', '/api/items', { category_id: komp.id, name: 'Kitas', location: 'Sandėlis', count: 1, serials: 'SN-A' });
    assert.equal(dup.status, 409);

    const raw = await client(s.base)('POST', '/api/login', 'ne-json');
    assert.ok([400, 401, 422].includes(raw.status));

    const sum = await resp('POST', '/api/purchase-orders', { supplier_id: sups[0].id, lines: [
      { category_id: komp.id, description: 'Monitorius', qty: 2, unit_price_eur: '199,999' }] });
    assert.equal(sum.status, 422, 'kaina su daugiau nei 2 skaitmenimis po kablelio atmetama');
  } finally {
    s.stop();
  }
});

test('prisijungimo blokavimas po 10 nesėkmių ir atrakinimas (NS06)', async () => {
  const s = await startServer();
  try {
    const c = client(s.base);
    for (let i = 0; i < 10; i++) {
      const r = await c('POST', '/api/login', { username: 'direktorius', password: 'klaida' + i });
      assert.equal(r.status, 401);
    }
    const locked = await c('POST', '/api/login', { username: 'direktorius', password: 'demo1234' });
    assert.equal(locked.status, 423, 'paskyra turi būti laikinai užrakinta');

    const admin = await login(s.base, 'admin');
    const users = (await admin('GET', '/api/admin/users')).data.items;
    const dir = users.find(u => u.username === 'direktorius');
    assert.equal((await admin('PUT', `/api/admin/users/${dir.id}`, { unlock: true })).status, 200);
    const ok = await client(s.base)('POST', '/api/login', { username: 'direktorius', password: 'demo1234' });
    assert.equal(ok.status, 200);
  } finally {
    s.stop();
  }
});

test('el. pašto klaidos: 5 bandymai ir būsena KLAIDA (FR34)', async () => {
  const s = await startServer({ IVIS_MAIL_FAIL: '1' });
  try {
    const head = await login(s.base, 'vadovas');
    const resp = await login(s.base, 'atsakingas');
    const admin = await login(s.base, 'admin');
    const recipient = (await head('GET', '/api/users')).data.items.find(u => u.full_name === 'Darbuotojas Du');
    const komp = (await resp('GET', '/api/categories')).data.items.find(c => c.code === 'KOMP');
    await head('POST', '/api/requests', { recipient_id: recipient.id, category_id: komp.id, reason: 'Testas', submit: 'on' });

    for (let i = 0; i < 5; i++) await admin('POST', '/api/admin/notifications/flush', { force: true });
    const failed = await admin('GET', '/api/admin/notifications?status=KLAIDA');
    assert.ok(failed.data.items.length >= 1);
    const n = failed.data.items[0];
    assert.equal(n.attempts, 5);
    assert.ok(n.last_error);

    const retry = await admin('POST', `/api/admin/notifications/${n.id}/retry`);
    assert.equal(retry.status, 200);
  } finally {
    s.stop();
  }
});
