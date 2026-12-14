'use strict';
const path = require('node:path');

const BASE = path.join(__dirname, '..');
const HOST = process.env.IVIS_HOST || '127.0.0.1';
const PORT = Number(process.env.IVIS_PORT || 8000);
const DB_FILE = process.env.IVIS_DB || path.join(BASE, 'data', 'ivis.db');

module.exports = {
  BASE,
  PUBLIC_DIR: path.join(BASE, 'public'),
  DB_FILE,
  OUTBOX_FILE: path.join(path.dirname(DB_FILE), 'el-pasto-outbox.jsonl'),
  HOST,
  PORT,
  BASE_URL: process.env.IVIS_URL || `http://${HOST}:${PORT}`,
  MAIL_FAIL: process.env.IVIS_MAIL_FAIL === '1',      // simuliuoti el. pašto klaidas (FR34)
  NO_WORKER: process.env.IVIS_NO_WORKER === '1',      // išjungti siuntimo darbininką (testams)
  SESSION_IDLE_MS: 15 * 60 * 1000,                    // NS06
  MAX_FAILED_LOGINS: 10,                              // NS06
  LOCK_MS: 15 * 60 * 1000,                            // NS06
  MAX_MAIL_ATTEMPTS: 5,                               // FR34
  PBKDF2_ITER: 200000,                                // NS03
  TZ: 'Europe/Vilnius',                               // NV04
  COOKIE: 'ivis_sid',
  CSP: "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
  ROLE: {
    EMP: 'darbuotojas',
    HEAD: 'padalinio_vadovas',
    RESP: 'atsakingas_asmuo',
    FIN: 'finansu_skyrius',
    DIR: 'generalinis_direktorius',
    ADM: 'administratorius',
  },
  ITEM_STATUS: ['LAISVAS', 'REZERVUOTAS', 'NAUDOJAMAS', 'SUGADINTAS'],
  REQ_STATUS: ['SUKURTA', 'PATEIKTA', 'PATVIRTINTA', 'ATMESTA', 'IVYKDYTA', 'ATSAUKTA'],
  PRIORITIES: ['itprastas', 'aukstas', 'skubus'],
  ACT_OPEN: ['RENGIAMAS', 'LAUKIA_PATVIRTINIMO'],
};
