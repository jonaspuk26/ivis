'use strict';
/**
 * Duomenų bazės prieiga (SQLite, įmontuotas node:sqlite – jokių išorinių paketų).
 * Transakcijos – tikros (BEGIN/COMMIT/ROLLBACK). Visi SQL parametrai – pozicinės „?“.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { DB_FILE } = require('./config');
const { nowIso, uuid } = require('./util');

const SCHEMA_FILE = path.join(__dirname, '..', 'db', 'schema.sql');
let conn = null;
const cache = new Map();

function open(file = DB_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  conn = new DatabaseSync(file);
  conn.exec('PRAGMA journal_mode = WAL');
  conn.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  cache.clear();
  return conn;
}

function close() {
  if (conn) conn.close();
  conn = null;
  cache.clear();
}

/** node:sqlite nepriima undefined/boolean reikšmių – paverčiame į NULL / 0–1. */
function clean(params) {
  return params.map(v => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
}
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = conn.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}
const all = (sql, ...params) => stmt(sql).all(...clean(params));
const get = (sql, ...params) => {
  const r = stmt(sql).get(...clean(params));
  return r === undefined ? null : r;
};
const run = (sql, ...params) => stmt(sql).run(...clean(params));
const count = (sql, ...params) => Number(get(sql, ...params).c);

/** Transakcija: viskas arba nieko. Klaida → ROLLBACK ir klaida perduodama toliau. */
function tx(fn) {
  conn.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (e) {
    conn.exec('ROLLBACK');
    throw e;
  }
}

/** Sekantis numeris formatu PREFIX0001 (pvz., UZK-0001). Praleidžia jau užimtus. */
function nextNumber(table, column, prefix, width) {
  let i = count(`SELECT COUNT(*) AS c FROM ${table}`) + 1;
  for (;;) {
    const num = prefix + String(i).padStart(width, '0');
    if (!get(`SELECT 1 AS x FROM ${table} WHERE ${column} = ?`, num)) return num;
    i += 1;
  }
}

/**
 * Auditas (PF04). opts.user – sesijos ar prisijungimo vartotojas (turi paskyra_id);
 * jei vartotojo nėra (nepavykęs prisijungimas, sistema) – opts.username įrašomas į detales.
 */
function audit(action, opts = {}) {
  const u = opts.user || null;
  const label = u ? null : (opts.username || null);
  const details = [label ? `(${label})` : null, opts.details || null].filter(Boolean).join(' ') || null;
  run(
    `INSERT INTO AuditoĮrašas (id, paskyra_id, laikas, veiksmas, objekto_tipas, objekto_id, rezultatas, detalės)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(), u ? u.paskyra_id : null, nowIso(), action, opts.type || '—',
    opts.id !== undefined && opts.id !== null ? String(opts.id) : null,
    opts.result || 'OK', details,
  );
}

module.exports = { open, close, all, get, run, count, tx, nextNumber, audit };
