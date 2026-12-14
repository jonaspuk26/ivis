'use strict';
const crypto = require('node:crypto');
const { TZ, PBKDF2_ITER, PRIORITIES, ROLE } = require('./config');

// ---------------------------------------------------------------- klaidos, atsakymai
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new ApiError(status, message); };

class Reply {
  constructor(status, body, headers = {}) {
    this.status = status;
    this.body = body;
    this.headers = headers;
    this.raw = null;
    this.ctype = null;
    this.filename = null;
  }
}
function rawReply(buf, ctype, filename = null) {
  const r = new Reply(200, null);
  r.raw = buf;
  r.ctype = ctype;
  r.filename = filename;
  return r;
}

// ---------------------------------------------------------------- laikas (Europe/Vilnius)
const dtfParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function tzOffsetMs(ms) {
  const p = {};
  for (const x of dtfParts.formatToParts(new Date(ms))) p[x.type] = x.value;
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall - (ms - (((ms % 1000) + 1000) % 1000));
}
/** Vilniaus vidurnaktis nurodytą dieną (YYYY-MM-DD) → UTC milisekundėmis. */
function localMidnight(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const t1 = guess - tzOffsetMs(guess);
  return guess - tzOffsetMs(t1);
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const vilniusToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const isoOf = ms => new Date(ms).toISOString().slice(0, 19) + 'Z';   // 2026-12-13T10:00:00Z
const nowIso = () => isoOf(Date.now());
/** Laikas rodomas Europe/Vilnius laiku: YYYY-MM-DD HH:mm */
function fmtVilnius(iso) {
  if (!iso) return '';
  const p = {};
  for (const x of dtfParts.formatToParts(new Date(Date.parse(iso)))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function eurPlain(cents) {
  return cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ',');
}
const uuid = () => crypto.randomUUID();

// ---------------------------------------------------------------- slaptažodžiai (NS03)
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.pbkdf2Sync(pw, salt, PBKDF2_ITER, 32, 'sha256');
  return `pbkdf2_sha256$${PBKDF2_ITER}$${salt.toString('hex')}$${dk.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [alg, iter, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'pbkdf2_sha256') return false;
  const dk = crypto.pbkdf2Sync(String(pw), Buffer.from(saltHex, 'hex'), Number(iter), 32, 'sha256');
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === dk.length && crypto.timingSafeEqual(dk, expected);
}
function checkNewPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) fail(422, 'Slaptažodis turi būti bent 8 simbolių.');
  return pw;
}

// ---------------------------------------------------------------- įvesties tikrinimas
function flag(v, def = true) {
  if (v === undefined || v === null) return def;
  return !(v === false || v === 0 || v === '0' || v === 'false' || v === '');
}
function reqStr(d, key, label, max = 255, required = true) {
  const v = d[key];
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (required) fail(422, `Laukas „${label}“ privalomas.`);
    return null;
  }
  const s = String(v).trim();
  if (s.length > max) fail(422, `Laukas „${label}“ per ilgas (daugiausiai ${max} simb.).`);
  return s;
}
/** Identifikatorius (UUID) – privalomas laukas. */
function idOf(v, label) {
  if (v === undefined || v === null || String(v).trim() === '') fail(422, `Laukas „${label}“ privalomas.`);
  return String(v).trim();
}
function toInt(v, label) {
  if (v === undefined || v === null || v === '') fail(422, `Laukas „${label}“ privalomas.`);
  const n = Number(v);
  if (!Number.isInteger(n)) fail(422, `Laukas „${label}“ turi būti sveikasis skaičius.`);
  return n;
}
function reqInt(v, label, min = null, max = null) {
  const n = toInt(v, label);
  if (min !== null && n < min) fail(422, `Laukas „${label}“ turi būti ne mažesnis nei ${min}.`);
  if (max !== null && n > max) fail(422, `Laukas „${label}“ turi būti ne didesnis nei ${max}.`);
  return n;
}
function reqDate(d, key, label, required = true) {
  const v = d[key];
  if (v === undefined || v === null || v === '') {
    if (required) fail(422, `Laukas „${label}“ privalomas.`);
    return null;
  }
  const dt = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
  if (!dt || isNaN(dt) || dt.toISOString().slice(0, 10) !== v) fail(422, `Laukas „${label}“ turi būti formatu YYYY-MM-DD.`);
  return v;
}
/** Suma eurais (pvz. „800,00“) → sveikasis centų skaičius (NV03: tiksli aritmetika). */
function eurToCents(v, label) {
  if (v === undefined || v === null || v === '') fail(422, `Laukas „${label}“ privalomas.`);
  const s = String(v).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) fail(422, `Laukas „${label}“ – skaičius su ne daugiau kaip 2 skaitmenimis po kablelio (pvz., 800,00).`);
  return Math.round(Number(s) * 100);
}
function parseSerials(raw, count) {
  if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) return null;
  let items;
  if (typeof raw === 'string') items = raw.split(/[\n,;]+/);
  else if (Array.isArray(raw)) items = raw.map(String);
  else fail(422, 'Serijiniai numeriai turi būti tekstas arba sąrašas.');
  items = items.map(s => s.trim()).filter(Boolean);
  if (items.length > count) fail(422, `Serijinių numerių (${items.length}) daugiau nei vienetų (${count}).`);
  if (new Set(items).size !== items.length) fail(422, 'Serijiniai numeriai kartojasi.');
  return items.length ? items : null;
}
function checkRole(v) {
  if (!Object.values(ROLE).includes(v)) fail(422, 'Pasirinkite tinkamą rolę.');
  return v;
}
function checkPriority(v) {
  if (!PRIORITIES.includes(v)) fail(422, 'Pasirinkite tinkamą prioritetą.');
  return v;
}

const cmp = (a, b) => {
  const x = String(a ?? '');
  const y = String(b ?? '');
  return x < y ? -1 : x > y ? 1 : 0;
};

module.exports = {
  ApiError, fail, Reply, rawReply,
  localMidnight, addDays, vilniusToday, isoOf, nowIso, fmtVilnius, eurPlain, uuid,
  hashPassword, checkPassword, checkNewPassword,
  flag, reqStr, idOf, toInt, reqInt, reqDate, eurToCents, parseSerials, checkRole, checkPriority, cmp,
};
