'use strict';
/** API maršrutai. Atsakymų forma sutampa su public/app.js. */
const crypto = require('node:crypto');
const C = require('./config');
const { ROLE, ITEM_STATUS, REQ_STATUS, ACT_OPEN, PRIORITIES, BASE_URL, MAX_FAILED_LOGINS, LOCK_MS, COOKIE, MAX_MAIL_ATTEMPTS } = C;
const db = require('./db');
const { all, get, run, count, nextNumber, audit, tx } = db;
const { enqueueMail, processOutbox } = require('./mail');
const U = require('./util');
const { fail, Reply, rawReply, idOf, toInt, reqStr, reqInt, reqDate, eurToCents, parseSerials, checkRole, checkPriority,
  flag, cmp, localMidnight, addDays, vilniusToday, isoOf, nowIso, fmtVilnius, eurPlain, uuid,
  hashPassword, checkPassword, checkNewPassword } = U;
const D = require('./domain');
const { needRole, needResponsible, mustGet, userById, userByUsername, activeUsers, activeUsersWithRole,
  nameOf, deptName, addr, roleId, pubUser, departmentOrNull, isResponsible, activeCategory, activeSupplier, getRecipient,
  itemVisible, requestVisible, actVisible, returnVisible, actView, returnView, respView, poView, confirmedFor,
  insertMovement, createUnits, completeAct, notifyEvaluators, snapshotVersion } = D;

const ROUTES = [];
function route(method, pattern, fn, opts = {}) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  ROUTES.push({ method, rx, keys, auth: opts.auth !== false, fn });
}

function csvReply(rows, columns, filename) {
  const cell = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(c => c[1]).join(';')]
    .concat(rows.map(r => columns.map(c => cell(r[c[0]])).join(';')));
  return rawReply(Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'), 'text/csv; charset=utf-8', filename);
}

const ITEM_CSV = [['asset_code', 'Turto kodas'], ['name', 'Pavadinimas'], ['category', 'Kategorija'],
  ['serial_no', 'Serijinis nr.'], ['status', 'Būsena'], ['holder_name', 'Naudotojas'],
  ['department_name', 'Padalinys'], ['location', 'Vieta'], ['acquired_on', 'Įsigijimo data'], ['value_eur', 'Vertė (EUR)']];
const MOVE_CSV = [['ts', 'Laikas (Vilnius)'], ['type', 'Tipas'], ['asset_code', 'Turto kodas'], ['item_name', 'Pavadinimas'],
  ['from_name', 'Iš'], ['to_name', 'Kam'], ['document', 'Dokumentas'], ['note', 'Pastaba'], ['actor_name', 'Atliko']];
const ASSIGNED_CSV = [['assigned_at', 'Perduota (Vilnius)'], ['document', 'Aktas'], ['asset_code', 'Turto kodas'],
  ['item_name', 'Pavadinimas'], ['category', 'Kategorija'], ['serial_no', 'Serijinis nr.'],
  ['holder_name', 'Naudotojas'], ['department_name', 'Padalinys']];

const ADMIN_ROLES = [ROLE.EMP, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR];   // visi, kurie gali matyti inventorių

// ---- autentifikacija
route('POST', '/api/login', ({ body }) => {
  const username = reqStr(body, 'username', 'Prisijungimo vardas', 64);
  const password = typeof body.password === 'string' ? body.password : '';
  const row = userByUsername(username);
  const now = Date.now();
  if (row && row.locked_until && Date.parse(row.locked_until) > now) {
    audit('PRISIJUNGIMAS', { user: row, type: 'vartotojas', id: row.id, username, result: 'UZBLOKUOTA' });
    return new Reply(423, { error: 'Paskyra laikinai užblokuota dėl nesėkmingų bandymų. Bandykite vėliau.' });
  }
  if (!row || !row.active || !checkPassword(password, row.password_hash)) {
    if (row) {
      const fails = row.failed_logins + 1;
      const lock = fails >= MAX_FAILED_LOGINS ? isoOf(now + LOCK_MS) : null;
      run('UPDATE Paskyra SET neteisingi_bandymai = ?, užrakinta_iki = ? WHERE id = ?',
        lock ? 0 : fails, lock, row.paskyra_id);
    }
    audit('PRISIJUNGIMAS', { user: row, type: 'vartotojas', id: row ? row.id : null, username, result: 'NESEKME' });
    return new Reply(401, { error: 'Neteisingas prisijungimo vardas arba slaptažodis.' });
  }
  run('UPDATE Paskyra SET neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE id = ?', row.paskyra_id);
  const token = D.openSession(row.id);
  audit('PRISIJUNGIMAS', { user: row, type: 'vartotojas', id: row.id });
  return new Reply(200, { user: pubUser(row) },
    { 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict` });
}, { auth: false });

route('POST', '/api/logout', ({ user, token }) => {
  D.closeSession(token);
  audit('ODJUNGIMAS', { user, type: 'vartotojas', id: user.id });
  return new Reply(200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict` });
});

route('GET', '/api/me', ({ user }) => ({
  user: pubUser(user),
  responsible: user.role === ROLE.RESP && isResponsible(user.id),
}));

route('GET', '/api/dashboard', ({ user }) => {
  const tiles = [];
  const add = (label, value, link) => tiles.push({ label, value, link });
  const today = vilniusToday();
  if (user.role === ROLE.EMP) {
    add('Mano inventorius', count(
      'SELECT COUNT(*) AS c FROM Priskyrimas WHERE darbuotojas_id = ? AND pabaiga IS NULL', user.id), '#/inventorius');
    add('Laukia mano gavimo patvirtinimo', count(
      `SELECT COUNT(*) AS c FROM PerdavimoAktas a WHERE a.gavėjas_id = ? AND a.būsena = 'LAUKIA_PATVIRTINIMO'
         AND NOT EXISTS (SELECT 1 FROM DokumentoPatvirtinimas p WHERE p.dokumentas_id = a.dokumentas_id
           AND p.versija = a.versija AND p.šalies_vaidmuo = 'GAVĖJAS')`, user.id), '#/aktai');
    add('Mano pateikti grąžinimo prašymai', count(
      "SELECT COUNT(*) AS c FROM GrąžinimoPrašymas WHERE autorius_id = ? AND būsena = 'PATEIKTAS'", user.id), '#/grazinimai');
  } else if (user.role === ROLE.HEAD) {
    const cnt = st => count('SELECT COUNT(*) AS c FROM PriskyrimoUžklausa WHERE padalinys_id = ?'
      + (st ? ' AND būsena = ?' : ''), user.department_id, ...(st ? [st] : []));
    add('Padalinio užklausos', cnt(null), '#/uzklausos');
    add('Laukia įvertinimo', cnt('PATEIKTA'), '#/uzklausos');
    add('Patvirtintos, laukia perdavimo', cnt('PATVIRTINTA'), '#/uzklausos');
    add('Padalinio inventorius', all(D.ITEM_SQL).filter(v => itemVisible(user, v)).length, '#/inventorius');
  } else if (user.role === ROLE.RESP) {
    add('Laukia įvertinimo', count("SELECT COUNT(*) AS c FROM PriskyrimoUžklausa WHERE būsena = 'PATEIKTA'"), '#/uzklausos');
    add('Aktai laukia patvirtinimo', count("SELECT COUNT(*) AS c FROM PerdavimoAktas WHERE būsena = 'LAUKIA_PATVIRTINIMO'"), '#/aktai');
    add('Grąžinimo prašymų', count("SELECT COUNT(*) AS c FROM GrąžinimoPrašymas WHERE būsena = 'PATEIKTAS'"), '#/grazinimai');
    add('Atviri pirkimo užsakymai', count(
      "SELECT COUNT(*) AS c FROM PirkimoUžsakymas WHERE būsena IN ('RENGIAMAS', 'UZSAKYTAS', 'DALINAI_GAUTAS')"), '#/pirkimai');
    add('Laisvas inventorius', count("SELECT COUNT(*) AS c FROM InventoriausVienetas WHERE būsena = 'LAISVAS'"), '#/inventorius');
  } else if (user.role === ROLE.FIN) {
    add('Neapmokėtos sąskaitos', count("SELECT COUNT(*) AS c FROM Sąskaita WHERE apmokėjimo_būsena = 'NEAPMOKETA'"), '#/saskaitos');
    add('Inventorius be įsigijimo sąskaitos', count('SELECT COUNT(*) AS c FROM InventoriausVienetas WHERE sąskaita_id IS NULL'), '#/inventorius');
    add('Visas inventorius', count('SELECT COUNT(*) AS c FROM InventoriausVienetas'), '#/inventorius');
  } else if (user.role === ROLE.DIR) {
    add('Naudojamas inventorius', count("SELECT COUNT(*) AS c FROM InventoriausVienetas WHERE būsena = 'NAUDOJAMAS'"), '#/inventorius');
    add('Laisvas inventorius', count("SELECT COUNT(*) AS c FROM InventoriausVienetas WHERE būsena = 'LAISVAS'"), '#/inventorius');
    add('Atviros užklausos', count("SELECT COUNT(*) AS c FROM PriskyrimoUžklausa WHERE būsena IN ('PATEIKTA', 'PATVIRTINTA')"), '#/uzklausos');
    add('Aktyvios atsakomybės', count(
      'SELECT COUNT(*) AS c FROM AtsakomybėsPaskyrimas WHERE pradžia <= ? AND (pabaiga IS NULL OR pabaiga >= ?)', today, today), '#/atsakomybes');
  } else if (user.role === ROLE.ADM) {
    add('Aktyvūs vartotojai', activeUsers().length, '#/admin/vartotojai');
    add('Nepavykę pranešimai', count("SELECT COUNT(*) AS c FROM Pranešimas WHERE būsena = 'KLAIDA'"), '#/admin/pranesimai');
    const startToday = isoOf(localMidnight(today));
    add('Audito įrašai šiandien', count('SELECT COUNT(*) AS c FROM AuditoĮrašas WHERE laikas >= ?', startToday), '#/admin/auditas');
  }
  return { role: user.role, tiles };
});

// ---- žinynai
route('GET', '/api/departments', () => ({
  items: all('SELECT id, kodas AS code, pavadinimas AS name, aktyvus AS active FROM Padalinys')
    .map(d => ({ ...d, active: !!d.active })).sort((a, b) => a.name.localeCompare(b.name, 'lt')),
}));

route('GET', '/api/categories', () => ({
  items: all('SELECT id, kodas AS code, pavadinimas AS name, aprašymas AS description, aktyvi AS active FROM Kategorija')
    .map(c => ({ ...c, description: c.description || '', active: !!c.active })).sort((a, b) => a.name.localeCompare(b.name, 'lt')),
}));

route('POST', '/api/categories', ({ user, body }) => {
  needResponsible(user);
  const code = reqStr(body, 'code', 'Kodas', 16).toUpperCase();
  if (get('SELECT 1 AS x FROM Kategorija WHERE kodas = ?', code)) fail(409, 'Tokia kategorijos kodas jau yra.');
  const id = uuid();
  run('INSERT INTO Kategorija (id, kodas, pavadinimas, aprašymas, aktyvi) VALUES (?, ?, ?, ?, 1)',
    id, code, reqStr(body, 'name', 'Pavadinimas', 120), reqStr(body, 'description', 'Aprašymas', 500, false) || '');
  audit('SUKURTA', { user, type: 'kategorija', id, details: code });
  return new Reply(201, { id });
});

route('PUT', '/api/categories/:id', ({ user, params, body }) => {
  needResponsible(user);
  const c = mustGet('Kategorija', idOf(params.id), 'Kategorija nerasta.');
  const name = reqStr(body, 'name', 'Pavadinimas', 120, false) || c.pavadinimas;
  const d = reqStr(body, 'description', 'Aprašymas', 500, false);
  const active = 'active' in body ? flag(body.active) : !!c.aktyvi;
  run('UPDATE Kategorija SET pavadinimas = ?, aprašymas = ?, aktyvi = ? WHERE id = ?',
    name, d !== null ? d : c.aprašymas, active, c.id);
  audit('KEISTA', { user, type: 'kategorija', id: c.id });
  return { ok: true };
});

const SUPPLIER_SQL = `SELECT id, įmonės_kodas AS company_code, pavadinimas AS name, kontaktai AS contacts, aktyvus AS active FROM Tiekėjas`;
route('GET', '/api/suppliers', ({ user }) => {
  needRole(user, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  return {
    items: all(SUPPLIER_SQL).map(s => ({ ...s, contacts: s.contacts || '', active: !!s.active }))
      .sort((a, b) => a.name.localeCompare(b.name, 'lt')),
  };
});

route('POST', '/api/suppliers', ({ user, body }) => {
  needResponsible(user);
  const code = reqStr(body, 'company_code', 'Įmonės kodas', 9);
  if (!/^\d{9}$/.test(code)) fail(422, 'Įmonės kodas – 9 skaitmenys.');
  if (get('SELECT 1 AS x FROM Tiekėjas WHERE įmonės_kodas = ?', code)) fail(409, 'Tiekėjas su tokiu įmonės kodu jau yra.');
  const id = uuid();
  run('INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)',
    id, code, reqStr(body, 'name', 'Pavadinimas', 160), reqStr(body, 'contacts', 'Darbiniai kontaktai', 300, false) || '');
  audit('SUKURTA', { user, type: 'tiekejas', id, details: code });
  return new Reply(201, { id });
});

route('PUT', '/api/suppliers/:id', ({ user, params, body }) => {
  needResponsible(user);
  const s = mustGet('Tiekėjas', idOf(params.id), 'Tiekėjas nerastas.');
  const name = reqStr(body, 'name', 'Pavadinimas', 160, false) || s.pavadinimas;
  const c = reqStr(body, 'contacts', 'Darbiniai kontaktai', 300, false);
  const active = 'active' in body ? flag(body.active) : !!s.aktyvus;
  run('UPDATE Tiekėjas SET pavadinimas = ?, kontaktai = ?, aktyvus = ? WHERE id = ?',
    name, c !== null ? c : s.kontaktai, active, s.id);
  audit('KEISTA', { user, type: 'tiekejas', id: s.id });
  return { ok: true };
});

route('GET', '/api/users', ({ user, query }) => {
  needRole(user, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  let list = activeUsers();
  if (query.role) list = list.filter(u => u.role === query.role);
  if (user.role === ROLE.HEAD) list = list.filter(u => u.department_id === user.department_id && u.role === ROLE.EMP);
  return { items: list.map(u => ({ id: u.id, full_name: u.full_name, role: u.role, department_id: u.department_id })) };
});

// ---- administravimas
route('GET', '/api/admin/users', ({ user }) => {
  needRole(user, ROLE.ADM);
  return {
    items: all(D.USER_SQL).map(D.toUser).sort((a, b) => cmp(a.username, b.username)).map(u => ({
      id: u.id, username: u.username, full_name: u.full_name, email: u.email, role: u.role,
      department_id: u.department_id, department_name: u.department_name, active: !!u.active,
      locked_until: u.locked_until,
    })),
  };
});

route('POST', '/api/admin/users', ({ user, body }) => {
  needRole(user, ROLE.ADM);
  const username = reqStr(body, 'username', 'Prisijungimo vardas', 64);
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) fail(422, 'Prisijungimo vardas – 3–64 lotyniški simboliai, skaičiai, taškas arba brūkšnys.');
  if (get('SELECT 1 AS x FROM Paskyra WHERE prisijungimas = ?', username)) fail(409, 'Toks prisijungimo vardas jau yra.');
  const role = checkRole(body.role);
  const depId = departmentOrNull(body.department_id);
  if ([ROLE.EMP, ROLE.HEAD].includes(role) && !depId) fail(422, 'Darbuotojui ir padalinio vadovui nurodykite padalinį.');
  const fullName = reqStr(body, 'full_name', 'Vardas, pavardė', 120);
  const email = reqStr(body, 'email', 'El. paštas', 120, false);
  const hash = hashPassword(checkNewPassword(body.password));
  const id = uuid();
  run('INSERT INTO Darbuotojas (id, kodas, padalinys_id, vardas_pavardė, el_paštas, aktyvus) VALUES (?, ?, ?, ?, ?, 1)',
    id, nextNumber('Darbuotojas', 'kodas', 'DRB-', 4), depId, fullName, email);
  run(`INSERT INTO Paskyra (id, darbuotojas_id, rolė_id, prisijungimas, slaptažodžio_maiša, aktyvi, neteisingi_bandymai, užrakinta_iki)
       VALUES (?, ?, ?, ?, ?, 1, 0, NULL)`, uuid(), id, roleId(role), username, hash);
  audit('SUKURTA', { user, type: 'vartotojas', id, details: username });
  return new Reply(201, { id });
});

route('PUT', '/api/admin/users/:id', ({ user, params, body }) => {
  needRole(user, ROLE.ADM);
  const u = userById(idOf(params.id));
  if (!u) fail(404, 'Vartotojas nerastas.');
  const role = 'role' in body ? checkRole(body.role) : u.role;
  const dep = 'department_id' in body ? departmentOrNull(body.department_id) : u.department_id;
  const active = 'active' in body ? flag(body.active) : u.active;
  if (u.id === user.id && !active) fail(422, 'Negalite užblokuoti savo paskyros.');
  if ([ROLE.EMP, ROLE.HEAD].includes(role) && !dep) fail(422, 'Darbuotojui ir padalinio vadovui nurodykite padalinį.');
  const fullName = reqStr(body, 'full_name', 'Vardas, pavardė', 120, false) || u.full_name;
  const email = reqStr(body, 'email', 'El. paštas', 120, false);
  run('UPDATE Darbuotojas SET vardas_pavardė = ?, el_paštas = ?, padalinys_id = ?, aktyvus = ? WHERE id = ?',
    fullName, email !== null ? email : u.email, dep, active ? 1 : 0, u.id);
  run('UPDATE Paskyra SET rolė_id = ?, aktyvi = ? WHERE darbuotojas_id = ?', roleId(role), active ? 1 : 0, u.id);
  if (body.unlock) run('UPDATE Paskyra SET neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE darbuotojas_id = ?', u.id);
  if (!active) D.dropSessions(u.id);
  audit('KEISTA', { user, type: 'vartotojas', id: u.id, details: active ? '' : 'užblokuota' });
  return { ok: true };
});

route('POST', '/api/admin/users/:id/password', ({ user, params, body }) => {
  needRole(user, ROLE.ADM);
  const u = userById(idOf(params.id));
  if (!u) fail(404, 'Vartotojas nerastas.');
  const hash = hashPassword(checkNewPassword(body.password));
  run('UPDATE Paskyra SET slaptažodžio_maiša = ?, neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE darbuotojas_id = ?', hash, u.id);
  D.dropSessions(u.id);
  audit('SLAPTAZODIS', { user, type: 'vartotojas', id: u.id, details: 'administratoriaus atstatymas' });
  return { ok: true };
});

route('POST', '/api/admin/departments', ({ user, body }) => {
  needRole(user, ROLE.ADM);
  const code = reqStr(body, 'code', 'Kodas', 16).toUpperCase();
  if (get('SELECT 1 AS x FROM Padalinys WHERE kodas = ?', code)) fail(409, 'Padalinio kodas jau egzistuoja.');
  const id = uuid();
  run('INSERT INTO Padalinys (id, kodas, pavadinimas, vadovas_id, aktyvus) VALUES (?, ?, ?, NULL, 1)',
    id, code, reqStr(body, 'name', 'Pavadinimas', 120));
  audit('SUKURTA', { user, type: 'padalinys', id, details: code });
  return new Reply(201, { id });
});

route('PUT', '/api/admin/departments/:id', ({ user, params, body }) => {
  needRole(user, ROLE.ADM);
  const d = mustGet('Padalinys', idOf(params.id), 'Padalinys nerastas.');
  const name = reqStr(body, 'name', 'Pavadinimas', 120, false) || d.pavadinimas;
  const active = 'active' in body ? flag(body.active) : !!d.aktyvus;
  run('UPDATE Padalinys SET pavadinimas = ?, aktyvus = ? WHERE id = ?', name, active ? 1 : 0, d.id);
  audit('KEISTA', { user, type: 'padalinys', id: d.id });
  return { ok: true };
});

// ---- inventorius
route('GET', '/api/items', ({ user, query }) => {
  needRole(user, ...ADMIN_ROLES);
  let list = all(D.ITEM_SQL).filter(v => itemVisible(user, v));
  if (query.q && query.q.trim()) {
    const s = query.q.trim().toLowerCase();
    list = list.filter(it => [it.asset_code, it.name, it.serial_no || ''].some(v => v.toLowerCase().includes(s)));
  }
  if (query.category_id) {
    const cid = idOf(query.category_id, 'Kategorija');
    list = list.filter(it => it.category_id === cid);
  }
  if (query.status) {
    if (!ITEM_STATUS.includes(query.status)) fail(422, 'Neteisinga būsena.');
    list = list.filter(it => it.status === query.status);
  }
  const views = list.map(v => ({ ...v, holder_id: v.holder_id || null }));
  const key = { asset_code: 'asset_code', name: 'name', status: 'status', acquired_on: 'acquired_on' }[query.sort] || 'asset_code';
  const dir = query.dir === 'desc' ? -1 : 1;
  views.sort((a, b) => cmp(a[key], b[key]) * dir || cmp(a.asset_code, b.asset_code));
  if (query.format === 'csv') {
    audit('EKSPORTAS', { user, type: 'inventorius', details: `${views.length} įrašų` });
    return csvReply(views.map(v => ({ ...v, value_eur: eurPlain(v.value_cents), acquired_on: v.acquired_on || '' })),
      ITEM_CSV, 'inventorius.csv');
  }
  return { items: views };
});

route('POST', '/api/items', ({ user, body }) => {
  needResponsible(user);
  const category = activeCategory(body.category_id);
  const name = reqStr(body, 'name', 'Pavadinimas', 120);
  const location = reqStr(body, 'location', 'Vieta', 120);
  const count_ = reqInt(body.count, 'Kiekis', 1, 200);
  const serials = parseSerials(body.serials, count_);
  const ids = createUnits(user, category.id, name, location, count_, serials, null, null);
  audit('REGISTRUOTA', { user, type: 'inventorius', id: ids[0], details: `${count_} vnt.` });
  return new Reply(201, { ids });
});

function itemDetail(id) {
  return get(`${D.ITEM_SQL} WHERE i.id = ?`, id);
}

route('GET', '/api/items/:id', ({ user, params }) => {
  needRole(user, ...ADMIN_ROLES);
  const it = itemDetail(idOf(params.id));
  if (!it) fail(404, 'Inventoriaus vienetas nerastas.');
  if (!itemVisible(user, it)) fail(404, 'Inventoriaus vienetas nerastas arba jo peržiūrai neturite teisių.');
  const movements = all(`${D.MOVEMENT_SQL} WHERE m.vienetas_id = ? ORDER BY m.laikas DESC, m.rowid DESC`, it.id);
  const openReturn = get(`${D.RETURN_SQL} JOIN Priskyrimas pr2 ON pr2.id = g.priskyrimas_id WHERE g.būsena = 'PATEIKTAS' AND pr2.vienetas_id = ?`, it.id);
  const openAct = get(`SELECT a.id AS id, a.numeris AS number, a.būsena AS status FROM PerdavimoAktas a
    WHERE a.vienetas_id = ? AND a.būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO')`, it.id);
  return {
    item: it,
    movements,
    open_return: openReturn ? returnView(openReturn) : null,
    open_act: openAct,
  };
});

route('POST', '/api/items/:id/acquisition', ({ user, params, body }) => {
  needRole(user, ROLE.FIN);
  const it = mustGet('InventoriausVienetas', idOf(params.id), 'Inventoriaus vienetas nerastas.');
  let invoiceId = it.sąskaita_id;
  if (body.invoice_id !== undefined && body.invoice_id !== null && body.invoice_id !== '') {
    invoiceId = mustGet('Sąskaita', idOf(body.invoice_id, 'Sąskaita'), 'Sąskaita nerasta.').id;
  }
  const acquired = body.acquired_on ? reqDate(body, 'acquired_on', 'Įsigijimo data') : it.įsigijimo_data;
  const value = body.value_eur !== undefined && body.value_eur !== '' ? eurToCents(body.value_eur, 'Vertė (EUR)') : it.vertė;
  run('UPDATE InventoriausVienetas SET sąskaita_id = ?, įsigijimo_data = ?, vertė = ?, versija = versija + 1 WHERE id = ?',
    invoiceId, acquired, value, it.id);
  audit('KEISTA', { user, type: 'inventorius', id: it.id, details: 'įsigijimo duomenys' });
  return { ok: true };
});

// ---- priskyrimo užklausos (U1, U8)
route('GET', '/api/requests', ({ user, query }) => {
  needRole(user, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  let list = all(`${D.REQUEST_SQL} ORDER BY r.rowid DESC`).filter(r => requestVisible(user, r));
  if (query.status) {
    if (!REQ_STATUS.includes(query.status)) fail(422, 'Neteisinga būsena.');
    list = list.filter(r => r.status === query.status);
  }
  return { items: list };
});

route('POST', '/api/requests', ({ user, body }) => {
  needRole(user, ROLE.HEAD);
  const recipient = getRecipient(user, body.recipient_id);
  const category = activeCategory(body.category_id);
  const reason = reqStr(body, 'reason', 'Poreikio priežastis', 500);
  const priority = checkPriority(body.priority || 'itprastas');
  const submit = flag(body.submit, false);
  const ts = nowIso();
  const id = uuid();
  const number = nextNumber('PriskyrimoUžklausa', 'numeris', 'UZK-', 4);
  run(
    `INSERT INTO PriskyrimoUžklausa (id, numeris, autorius_id, gavėjas_id, padalinys_id, kategorija_id, priežastis,
       prioritetas, būsena, sukurta, pateikta, sprendėjas_id, sprendimo_laikas, motyvas, versija)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 1)`,
    id, number, user.id, recipient.id, user.department_id, category.id, reason, priority,
    submit ? 'PATEIKTA' : 'SUKURTA', ts, submit ? ts : null,
  );
  if (submit) notifyEvaluators(id, number);
  audit(submit ? 'PATEIKTA' : 'SUKURTA', { user, type: 'uzklausa', id, details: number });
  return new Reply(201, { id, number });
});

route('GET', '/api/requests/:id', ({ user, params }) => {
  needRole(user, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  const rq = get(`${D.REQUEST_SQL} WHERE r.id = ?`, idOf(params.id));
  if (!rq) fail(404, 'Užklausa nerasta.');
  if (!requestVisible(user, rq)) fail(404, 'Užklausa nerasta arba jos peržiūrai neturite teisių.');
  const acts = all(`SELECT a.id AS id, a.numeris AS number, a.būsena AS status, a.vienetas_id AS item_id,
      i.turto_kodas AS asset_code, a.sukurta AS created_at, a.užbaigta AS completed_at
    FROM PerdavimoAktas a JOIN InventoriausVienetas i ON i.id = a.vienetas_id
    WHERE a.užklausa_id = ? ORDER BY a.rowid DESC`, rq.id);
  const orders = all(`SELECT id, numeris AS number, būsena AS status, sukurta AS created_at
    FROM PirkimoUžsakymas WHERE užklausa_id = ? ORDER BY rowid DESC`, rq.id);
  return { request: rq, acts, orders };
});

route('PUT', '/api/requests/:id', ({ user, params, body }) => {
  needRole(user, ROLE.HEAD);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.autorius_id !== user.id) fail(403, 'Galite keisti tik savo užklausas.');
  if (rq.būsena !== 'SUKURTA') fail(409, 'Pateiktos užklausos turinio keisti negalima.');
  if (toInt(body.expected_version, 'Versija') !== rq.versija) fail(409, 'Užklausa jau pakeista. Atnaujinkite puslapį ir bandykite dar kartą.');
  const recipient = getRecipient(user, body.recipient_id);
  const category = activeCategory(body.category_id);
  const reason = reqStr(body, 'reason', 'Poreikio priežastis', 500);
  const priority = checkPriority(body.priority || 'itprastas');
  run('UPDATE PriskyrimoUžklausa SET gavėjas_id = ?, kategorija_id = ?, priežastis = ?, prioritetas = ?, versija = versija + 1 WHERE id = ?',
    recipient.id, category.id, reason, priority, rq.id);
  audit('KEISTA', { user, type: 'uzklausa', id: rq.id, details: rq.numeris });
  return { ok: true, version: rq.versija + 1 };
});

route('POST', '/api/requests/:id/submit', ({ user, params }) => {
  needRole(user, ROLE.HEAD);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.autorius_id !== user.id) fail(403, 'Galite pateikti tik savo užklausas.');
  if (rq.būsena !== 'SUKURTA') fail(409, 'Užklausa jau pateikta arba jos pateikti negalima.');
  run("UPDATE PriskyrimoUžklausa SET būsena = 'PATEIKTA', pateikta = ?, versija = versija + 1 WHERE id = ?", nowIso(), rq.id);
  notifyEvaluators(rq.id, rq.numeris);
  audit('PATEIKTA', { user, type: 'uzklausa', id: rq.id, details: rq.numeris });
  return { ok: true };
});

route('POST', '/api/requests/:id/approve', ({ user, params }) => {
  needResponsible(user);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.būsena !== 'PATEIKTA') fail(409, 'Užklausa nėra pateikta vertinimui.');
  run(`UPDATE PriskyrimoUžklausa SET būsena = 'PATVIRTINTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = NULL,
       versija = versija + 1 WHERE id = ?`, user.id, nowIso(), rq.id);
  const author = userById(rq.autorius_id);
  if (author) enqueueMail(`UZK-OK-${rq.id}`, addr(author), `Užklausa ${rq.numeris} patvirtinta`,
    `Jūsų priskyrimo užklausa ${rq.numeris} patvirtinta.\nSistemoje: ${BASE_URL}/#/uzklausos/${rq.id}`);
  audit('PATVIRTINTA', { user, type: 'uzklausa', id: rq.id, details: rq.numeris });
  return { ok: true };
});

route('POST', '/api/requests/:id/reject', ({ user, params, body }) => {
  needResponsible(user);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.būsena !== 'PATEIKTA') fail(409, 'Užklausa nėra pateikta vertinimui.');
  const reason = reqStr(body, 'reason', 'Atmetimo motyvas', 500);
  run(`UPDATE PriskyrimoUžklausa SET būsena = 'ATMESTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = ?,
       versija = versija + 1 WHERE id = ?`, user.id, nowIso(), reason, rq.id);
  const author = userById(rq.autorius_id);
  if (author) enqueueMail(`UZK-ATM-${rq.id}`, addr(author), `Užklausa ${rq.numeris} atmesta`,
    `Jūsų priskyrimo užklausa ${rq.numeris} atmesta.\nMotyvas: ${reason}\nSistemoje: ${BASE_URL}/#/uzklausos/${rq.id}`);
  audit('ATMESTA', { user, type: 'uzklausa', id: rq.id, details: reason });
  return { ok: true };
});

route('POST', '/api/requests/:id/cancel', ({ user, params, body }) => {
  needRole(user, ROLE.HEAD);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.autorius_id !== user.id) fail(403, 'Galite atšaukti tik savo užklausas.');
  const hasActs = count('SELECT COUNT(*) AS c FROM PerdavimoAktas WHERE užklausa_id = ?', rq.id) > 0;
  const allowed = ['SUKURTA', 'PATEIKTA'].includes(rq.būsena) || (rq.būsena === 'PATVIRTINTA' && !hasActs);
  if (!allowed) fail(409, 'Šios užklausos atšaukti nebegalima.');
  run(`UPDATE PriskyrimoUžklausa SET būsena = 'ATSAUKTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = ?,
       versija = versija + 1 WHERE id = ?`, user.id, nowIso(), reqStr(body, 'reason', 'Priežastis', 500, false), rq.id);
  audit('ATSAUKTA', { user, type: 'uzklausa', id: rq.id, details: rq.numeris });
  return { ok: true };
});

// ---- perdavimo aktai (U3, U4)
route('POST', '/api/requests/:id/acts', ({ user, params, body }) => {
  needResponsible(user);
  const rq = mustGet('PriskyrimoUžklausa', idOf(params.id), 'Užklausa nerasta.');
  if (rq.būsena !== 'PATVIRTINTA') fail(409, 'Perdavimo aktą galima rengti tik patvirtintai užklausai.');
  if (count(`SELECT COUNT(*) AS c FROM PerdavimoAktas WHERE užklausa_id = ? AND būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO')`, rq.id) > 0) {
    fail(409, 'Šiai užklausai jau yra aktyvus perdavimo aktas.');
  }
  const it = get('SELECT * FROM InventoriausVienetas WHERE id = ?', idOf(body.item_id, 'Inventoriaus vienetas'));
  if (!it) fail(422, 'Inventoriaus vienetas nerastas.');
  if (it.kategorija_id !== rq.kategorija_id) fail(422, 'Vienetas nepriklauso užklausoje nurodytai kategorijai.');
  const recipient = userById(rq.gavėjas_id);
  if (!recipient || !recipient.active) fail(422, 'Gavėjas nebeaktyvus.');
  // Rezervavimas (FR07, FR08, ND03): būsena tikrinama ir keičiama vienoje transakcijoje.
  if (it.būsena !== 'LAISVAS' || count("SELECT COUNT(*) AS c FROM Rezervacija WHERE vienetas_id = ? AND būsena = 'AKTYVI'", it.id) > 0) {
    fail(409, 'Inventorius nėra laisvas. Pasirinkite kitą vienetą.');
  }
  const ts = nowIso();
  const actId = uuid();
  const number = nextNumber('PerdavimoAktas', 'numeris', 'AKT-', 4);
  run(
    `INSERT INTO PerdavimoAktas (id, numeris, užklausa_id, vienetas_id, perdavėjas_id, gavėjas_id, dokumentas_id, versija,
       būsena, sukurta, pateikta, užbaigta, anuliuota, anuliavimo_priežastis)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'RENGIAMAS', ?, NULL, NULL, NULL, NULL)`,
    actId, number, rq.id, it.id, user.id, recipient.id, ts,
  );
  run(`INSERT INTO Rezervacija (id, aktas_id, vienetas_id, rezervuotojas_id, pradžia, pabaiga, būsena)
       VALUES (?, ?, ?, ?, ?, NULL, 'AKTYVI')`, uuid(), actId, it.id, user.id, ts);
  run("UPDATE InventoriausVienetas SET būsena = 'REZERVUOTAS', versija = versija + 1 WHERE id = ?", it.id);
  audit('SUKURTA', { user, type: 'aktas', id: actId, details: `${number}, ${it.turto_kodas}` });
  return new Reply(201, { id: actId, number });
});

route('GET', '/api/acts', ({ user }) => {
  needRole(user, ...ADMIN_ROLES);
  return { items: all(`${D.ACT_SQL} ORDER BY a.rowid DESC`).filter(a => actVisible(user, a)).map(actView) };
});

/** Akto įrašas, jei vartotojas jį mato; kitaip 404. */
function visibleActRow(user, id) {
  const row = get(`${D.ACT_SQL} WHERE a.id = ?`, id);
  if (!row) fail(404, 'Perdavimo aktas nerastas.');
  if (!actVisible(user, row)) fail(404, 'Perdavimo aktas nerastas arba jo peržiūrai neturite teisių.');
  return row;
}

route('GET', '/api/acts/:id', ({ user, params }) => {
  needRole(user, ...ADMIN_ROLES);
  return { act: actView(visibleActRow(user, idOf(params.id))) };
});

route('GET', '/api/acts/:id/print', ({ user, params }) => {
  needRole(user, ...ADMIN_ROLES);
  const v = actView(visibleActRow(user, idOf(params.id)));
  return rawReply(Buffer.from(renderActHtml(v), 'utf8'), 'text/html; charset=utf-8');
});

function renderActHtml(a) {
  const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const conf = a.confirmations.map(c => `<tr><td>${c.party === 'perdavejas' ? 'Perduodantis' : 'Gaunantis'}</td>` +
    `<td>${e(c.user_name)}</td><td>${e(fmtVilnius(c.confirmed_at))}</td></tr>`).join('') ||
    '<tr><td colspan="3">Patvirtinimų dar nėra</td></tr>';
  return `<!DOCTYPE html><html lang="lt"><head><meta charset="utf-8"><title>${e(a.number)}</title>
<style>body{font-family:Arial,sans-serif;max-width:820px;margin:2em auto;color:#111}
table{border-collapse:collapse;width:100%;margin-bottom:1.5em}td,th{border:1px solid #888;padding:6px 8px;text-align:left}
th{width:32%;background:#f2f2f2}h1{font-size:20px}@media print{p.noprint{display:none}}</style></head><body>
<h1>Perdavimo-priėmimo aktas ${e(a.number)}</h1>
<p>Būsena: ${e(a.status)} · Sukurta: ${e(fmtVilnius(a.created_at))} (Europe/Vilnius)</p>
<table>
<tr><th>Inventoriaus kodas</th><td>${e(a.asset_code)}</td></tr>
<tr><th>Pavadinimas</th><td>${e(a.item_name)}</td></tr>
<tr><th>Serijinis numeris</th><td>${e(a.serial_no)}</td></tr>
<tr><th>Perduodantis (atsakingas asmuo)</th><td>${e(a.issuer_name)}</td></tr>
<tr><th>Gaunantis (darbuotojas)</th><td>${e(a.recipient_name)}</td></tr>
<tr><th>Užklausos numeris</th><td>${e(a.request_number)}</td></tr>
</table>
<h2>Patvirtinimai</h2>
<table><tr><th>Šalis</th><th>Asmuo</th><th>Laikas</th></tr>${conf}</table>
<p class="noprint">Dokumentą galima išsaugoti kaip PDF naudojant naršyklės spausdinimo funkciją (Ctrl+P).</p>
</body></html>`;
}

route('POST', '/api/acts/:id/send', ({ user, params }) => {
  needRole(user, ROLE.RESP);
  const a = mustGet('PerdavimoAktas', idOf(params.id), 'Perdavimo aktas nerastas.');
  if (a.perdavėjas_id !== user.id) fail(403, 'Aktą šalims gali pateikti jį parengęs atsakingas asmuo.');
  if (a.būsena !== 'RENGIAMAS') fail(409, 'Aktas jau pateiktas šalims arba anuliuotas.');
  const rq = mustGet('PriskyrimoUžklausa', a.užklausa_id);
  const it = mustGet('InventoriausVienetas', a.vienetas_id);
  const issuer = userById(a.perdavėjas_id);
  const recipient = userById(a.gavėjas_id);
  const ts = nowIso();
  const docId = uuid();
  run('INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, ?, ?, ?)',
    docId, a.numeris, 'PERDAVIMO_AKTAS', user.id, ts);
  snapshotVersion(docId, a.numeris, {
    aktas: a.numeris, užklausa: rq.numeris, turto_kodas: it.turto_kodas, pavadinimas: it.pavadinimas,
    serijinis_nr: it.serijinis_nr, perdavėjas: issuer.full_name, gavėjas: recipient.full_name,
  }, ts);
  run("UPDATE PerdavimoAktas SET būsena = 'LAUKIA_PATVIRTINIMO', pateikta = ?, dokumentas_id = ?, versija = 1 WHERE id = ?",
    ts, docId, a.id);
  if (recipient) enqueueMail(`AKT-SIUNT-${a.id}`, addr(recipient), `Perdavimo aktas ${a.numeris}: patvirtinkite gavimą`,
    `Jums perduodamas inventorius pagal aktą ${a.numeris}.\nPatvirtinkite gavimą sistemoje: ${BASE_URL}/#/aktai/${a.id}`);
  audit('PATEIKTA', { user, type: 'aktas', id: a.id, details: a.numeris });
  return { act: actView(get(`${D.ACT_SQL} WHERE a.id = ?`, a.id)) };
});

route('POST', '/api/acts/:id/confirm', ({ user, params }) => {
  const a = mustGet('PerdavimoAktas', idOf(params.id), 'Perdavimo aktas nerastas.');
  let party;
  if (user.id === a.perdavėjas_id) { needRole(user, ROLE.RESP); party = 'PERDAVĖJAS'; }
  else if (user.id === a.gavėjas_id) party = 'GAVĖJAS';
  else fail(403, 'Šio akto patvirtinti negalite.');
  if (a.būsena !== 'LAUKIA_PATVIRTINIMO') fail(409, 'Aktas dar nepateiktas šalims arba jau užbaigtas.');
  // Idempotencija (NJ04): pakartotinis patvirtinimas nesukuria antro įrašo (UNIQUE + tikrinimas).
  if (!confirmedFor(a, party)) {
    run(`INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta)
         VALUES (?, ?, ?, ?, ?, 'SISTEMA', ?)`, uuid(), a.dokumentas_id, a.versija, user.id, party, nowIso());
    audit('PATVIRTINTA', { user, type: 'aktas', id: a.id, details: party });
  }
  const total = count('SELECT COUNT(*) AS c FROM DokumentoPatvirtinimas WHERE dokumentas_id = ? AND versija = ?', a.dokumentas_id, a.versija);
  if (total === 2) completeAct(a.id, user);
  const row = get(`${D.ACT_SQL} WHERE a.id = ?`, a.id);
  return { act: actView(row), completed: row.status === 'UZBAIGTAS' };
});

route('POST', '/api/acts/:id/cancel', ({ user, params, body }) => {
  needRole(user, ROLE.RESP);
  const a = mustGet('PerdavimoAktas', idOf(params.id), 'Perdavimo aktas nerastas.');
  if (a.perdavėjas_id !== user.id) fail(403, 'Aktą gali anuliuoti jį parengęs atsakingas asmuo.');
  if (!ACT_OPEN.includes(a.būsena)) fail(409, 'Užbaigto arba jau anuliuoto akto anuliuoti nebegalima.');
  const reason = reqStr(body, 'reason', 'Anuliavimo priežastis', 500);
  const ts = nowIso();
  const released = run("UPDATE Rezervacija SET būsena = 'ATLAISVINTA', pabaiga = ? WHERE aktas_id = ? AND būsena = 'AKTYVI'", ts, a.id);
  if (released.changes > 0) run("UPDATE InventoriausVienetas SET būsena = 'LAISVAS', versija = versija + 1 WHERE id = ?", a.vienetas_id);
  run("UPDATE PerdavimoAktas SET būsena = 'ANULIUOTAS', anuliuota = ?, anuliavimo_priežastis = ? WHERE id = ?", ts, reason, a.id);
  const rec = userById(a.gavėjas_id);
  if (rec) enqueueMail(`AKT-ANUL-${a.id}`, addr(rec), `Perdavimo aktas ${a.numeris} anuliuotas`,
    `Perdavimo aktas ${a.numeris} anuliuotas.\nPriežastis: ${reason}`);
  audit('ANULIUOTA', { user, type: 'aktas', id: a.id, details: reason });
  return { act: actView(get(`${D.ACT_SQL} WHERE a.id = ?`, a.id)) };
});

// ---- grąžinimas (U5)
route('GET', '/api/returns', ({ user, query }) => {
  needRole(user, ...ADMIN_ROLES);
  let list = all(`${D.RETURN_SQL} ORDER BY g.rowid DESC`).filter(r => returnVisible(user, r));
  if (query.status) list = list.filter(r => r.status === query.status);
  return { items: list.map(returnView) };
});

route('GET', '/api/returns/:id', ({ user, params }) => {
  needRole(user, ...ADMIN_ROLES);
  const r = get(`${D.RETURN_SQL} WHERE g.id = ?`, idOf(params.id));
  if (!r) fail(404, 'Grąžinimo prašymas nerastas.');
  if (!returnVisible(user, r)) fail(404, 'Grąžinimo prašymas nerastas arba jo peržiūrai neturite teisių.');
  return { ret: returnView(r) };
});

route('POST', '/api/items/:id/returns', ({ user, params, body }) => {
  needRole(user, ROLE.EMP);
  const it = mustGet('InventoriausVienetas', idOf(params.id), 'Inventoriaus vienetas nerastas.');
  const pr = get('SELECT * FROM Priskyrimas WHERE vienetas_id = ? AND pabaiga IS NULL', it.id);
  if (!pr || pr.darbuotojas_id !== user.id) fail(404, 'Inventorius nerastas arba jis jums nepriskirtas.');
  if (it.būsena !== 'NAUDOJAMAS') fail(409, 'Grąžinti galima tik naudojamą inventorių.');
  if (count("SELECT COUNT(*) AS c FROM GrąžinimoPrašymas WHERE priskyrimas_id = ? AND būsena = 'PATEIKTAS'", pr.id) > 0) {
    fail(409, 'Šiam inventoriui jau pateiktas grąžinimo prašymas.');
  }
  const reason = reqStr(body, 'reason', 'Grąžinimo priežastis', 500);
  const desired = reqDate(body, 'desired_date', 'Pageidaujama data', false);
  const id = uuid();
  const number = nextNumber('GrąžinimoPrašymas', 'numeris', 'GR-', 4);
  run(`INSERT INTO GrąžinimoPrašymas (id, numeris, priskyrimas_id, autorius_id, priežastis, pageidaujama_data, pateikta, būsena, versija)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PATEIKTAS', 1)`, id, number, pr.id, user.id, reason, desired, nowIso());
  for (const r of activeUsersWithRole(ROLE.RESP)) {
    enqueueMail(`GR-NAUJAS-${id}-${r.id}`, addr(r), `Grąžinimo prašymas ${number}`,
      `Gautas grąžinimo prašymas ${number} (inventorius ${it.turto_kodas}).\nSistemoje: ${BASE_URL}/#/grazinimai/${id}`);
  }
  audit('SUKURTA', { user, type: 'grazinimas', id, details: number });
  return new Reply(201, { id, number });
});

route('PUT', '/api/returns/:id', ({ user, params, body }) => {
  needRole(user, ROLE.EMP);
  const rt = mustGet('GrąžinimoPrašymas', idOf(params.id), 'Grąžinimo prašymas nerastas.');
  const author = rt.autorius_id === user.id;
  if (!author) fail(403, 'Galite keisti tik savo prašymus.');
  if (rt.būsena !== 'PATEIKTAS') fail(409, 'Prašymas jau priimtas – keisti nebegalima.');
  if (toInt(body.expected_version, 'Versija') !== rt.versija) fail(409, 'Prašymas jau pakeistas. Atnaujinkite puslapį.');
  const reason = reqStr(body, 'reason', 'Grąžinimo priežastis', 500);
  const desired = reqDate(body, 'desired_date', 'Pageidaujama data', false);
  run('UPDATE GrąžinimoPrašymas SET priežastis = ?, pageidaujama_data = ?, versija = versija + 1 WHERE id = ?', reason, desired, rt.id);
  audit('KEISTA', { user, type: 'grazinimas', id: rt.id, details: rt.numeris });
  return { ok: true, version: rt.versija + 1 };
});

route('POST', '/api/returns/:id/receive', ({ user, params, body }) => {
  needResponsible(user);
  const rt = mustGet('GrąžinimoPrašymas', idOf(params.id), 'Grąžinimo prašymas nerastas.');
  if (rt.būsena !== 'PATEIKTAS') fail(409, 'Grąžinimas jau užbaigtas.');
  const pr = mustGet('Priskyrimas', rt.priskyrimas_id);
  const it = get('SELECT * FROM InventoriausVienetas WHERE id = ?', pr.vienetas_id);
  if (!it || it.būsena !== 'NAUDOJAMAS' || pr.pabaiga !== null || pr.darbuotojas_id !== rt.autorius_id) {
    fail(409, 'Inventoriaus būsena nebeatitinka grąžinimo prašymo.');
  }
  const cond = body.condition;
  if (!['tinkama', 'sugadinta'].includes(cond)) fail(422, 'Pasirinkite inventoriaus būklę.');
  const condDb = cond === 'tinkama' ? 'TINKAMA' : 'SUGADINTA';
  const remark = reqStr(body, 'remark', 'Pastaba', 500, false);
  const ts = nowIso();
  const docId = uuid();
  run('INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, ?, ?, ?)',
    docId, rt.numeris, 'GRAZINIMO_DOKUMENTAS', user.id, ts);
  snapshotVersion(docId, rt.numeris, {
    prašymas: rt.numeris, turto_kodas: it.turto_kodas, būklė: condDb, priėmėjas: user.full_name,
  }, ts);
  run(`INSERT INTO GrąžinimoDokumentas (id, prašymas_id, priėmėjas_id, dokumentas_id, versija, būklė, pastaba, priimta)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)`, uuid(), rt.id, user.id, docId, condDb, remark, ts);
  // D3 gyvavimo ciklas: priskyrimas nutraukiamas; vienetas – LAISVAS (tinkamas) arba SUGADINTAS.
  run('UPDATE Priskyrimas SET pabaiga = ? WHERE id = ?', ts, pr.id);
  run('UPDATE InventoriausVienetas SET būsena = ?, būklė = ?, versija = versija + 1 WHERE id = ?',
    cond === 'tinkama' ? 'LAISVAS' : 'SUGADINTAS', condDb, it.id);
  run("UPDATE GrąžinimoPrašymas SET būsena = 'PRIIMTAS', versija = versija + 1 WHERE id = ?", rt.id);
  insertMovement({
    type: 'GRAZINIMAS', itemId: it.id, actorId: user.id, ts,
    fromId: rt.autorius_id, toId: null, docId, docVersion: 1, note: `Būklė: ${cond}`,
  });
  for (const f of activeUsersWithRole(ROLE.FIN)) {
    enqueueMail(`GR-${rt.id}-${f.id}`, addr(f), `Turto grąžinimas (${rt.numeris})`,
      `Inventorius ${it.turto_kodas} grąžintas. Dokumentas: ${rt.numeris}.\nSistemoje: ${BASE_URL}/#/inventorius/${it.id}`);
  }
  audit('PRIIMTA', { user, type: 'grazinimas', id: rt.id, details: `${rt.numeris}, ${cond}` });
  return { ret: returnView(get(`${D.RETURN_SQL} WHERE g.id = ?`, rt.id)) };
});

// ---- pirkimai (U7, FR17, FR25)
route('GET', '/api/purchase-orders', ({ user }) => {
  needRole(user, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  return { items: all(`${D.PO_SQL} ORDER BY p.rowid DESC`).map(poView) };
});

route('POST', '/api/purchase-orders', ({ user, body }) => {
  needResponsible(user);
  const supplier = activeSupplier(body.supplier_id);
  let requestId = null;
  if (body.request_id !== undefined && body.request_id !== null && body.request_id !== '') {
    const rq = mustGet('PriskyrimoUžklausa', idOf(body.request_id, 'Užklausa'), 'Užklausa nerasta.');
    if (rq.būsena !== 'PATVIRTINTA') fail(422, 'Pirkimo poreikį galima sieti tik su patvirtinta užklausa.');
    requestId = rq.id;
  }
  if (!Array.isArray(body.lines) || body.lines.length === 0) fail(422, 'Pridėkite bent vieną poziciją.');
  if (body.lines.length > 50) fail(422, 'Užsakyme – daugiausiai 50 pozicijų.');
  const lines = body.lines.map((ln, i) => {
    if (!ln || typeof ln !== 'object') fail(422, `Pozicija ${i + 1}: neteisingi duomenys.`);
    return {
      categoryId: activeCategory(ln.category_id).id,
      description: reqStr(ln, 'description', `Pozicija ${i + 1}: pavadinimas`, 200),
      qty: reqInt(ln.qty, `Pozicija ${i + 1}: kiekis`, 1, 500),
      price: eurToCents(ln.unit_price_eur, `Pozicija ${i + 1}: vieneto kaina (EUR)`),
    };
  });
  const id = uuid();
  const number = nextNumber('PirkimoUžsakymas', 'numeris', 'PIR-', 4);
  run(`INSERT INTO PirkimoUžsakymas (id, numeris, užklausa_id, iniciatorius_id, tiekėjas_id, būsena, sukurta, užsakyta)
       VALUES (?, ?, ?, ?, ?, 'RENGIAMAS', ?, NULL)`, id, number, requestId, user.id, supplier.id, nowIso());
  for (const ln of lines) {
    run(`INSERT INTO PirkimoPozicija (id, užsakymas_id, kategorija_id, aprašymas, kiekis, gautas_kiekis, vieneto_kaina)
         VALUES (?, ?, ?, ?, ?, 0, ?)`, uuid(), id, ln.categoryId, ln.description, ln.qty, ln.price);
  }
  audit('SUKURTA', { user, type: 'pirkimas', id, details: number });
  return new Reply(201, { id, number });
});

route('GET', '/api/purchase-orders/:id', ({ user, params }) => {
  needRole(user, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  const po = get(`${D.PO_SQL} WHERE p.id = ?`, idOf(params.id));
  if (!po) fail(404, 'Pirkimo užsakymas nerastas.');
  return {
    order: poView(po),
    lines: all(`SELECT l.id AS id, l.kategorija_id AS category_id, k.pavadinimas AS category_name,
        l.aprašymas AS description, l.kiekis AS qty_ordered, l.gautas_kiekis AS qty_received,
        l.vieneto_kaina AS unit_price_cents, l.kiekis * l.vieneto_kaina AS line_total_cents
      FROM PirkimoPozicija l JOIN Kategorija k ON k.id = l.kategorija_id
      WHERE l.užsakymas_id = ? ORDER BY l.rowid`, po.id),
    invoices: all(`${D.INVOICE_SQL} WHERE s.užsakymas_id = ?`, po.id),
  };
});

route('POST', '/api/purchase-orders/:id/order', ({ user, params }) => {
  needResponsible(user);
  const po = mustGet('PirkimoUžsakymas', idOf(params.id), 'Pirkimo užsakymas nerastas.');
  if (po.būsena !== 'RENGIAMAS') fail(409, 'Užsakymas jau užsakytas arba atšauktas.');
  run("UPDATE PirkimoUžsakymas SET būsena = 'UZSAKYTAS', užsakyta = ? WHERE id = ?", nowIso(), po.id);
  audit('UZSAKYTA', { user, type: 'pirkimas', id: po.id, details: po.numeris });
  return { ok: true };
});

route('POST', '/api/purchase-orders/:id/cancel', ({ user, params }) => {
  needResponsible(user);
  const po = mustGet('PirkimoUžsakymas', idOf(params.id), 'Pirkimo užsakymas nerastas.');
  const received = count('SELECT COALESCE(SUM(gautas_kiekis), 0) AS c FROM PirkimoPozicija WHERE užsakymas_id = ?', po.id);
  if (!(po.būsena === 'RENGIAMAS' || (po.būsena === 'UZSAKYTAS' && received === 0))) fail(409, 'Užsakymo atšaukti nebegalima.');
  run("UPDATE PirkimoUžsakymas SET būsena = 'ATSAUKTAS' WHERE id = ?", po.id);
  audit('ATSAUKTA', { user, type: 'pirkimas', id: po.id, details: po.numeris });
  return { ok: true };
});

route('POST', '/api/purchase-orders/:id/receive', ({ user, params, body }) => {
  needResponsible(user);
  const po = mustGet('PirkimoUžsakymas', idOf(params.id), 'Pirkimo užsakymas nerastas.');
  if (!['UZSAKYTAS', 'DALINAI_GAUTAS'].includes(po.būsena)) fail(409, 'Gavimą galima registruoti tik užsakytam užsakymui.');
  const line = get('SELECT * FROM PirkimoPozicija WHERE id = ? AND užsakymas_id = ?', idOf(body.line_id, 'Pozicija'), po.id);
  if (!line) fail(422, 'Pozicija nerasta šiame užsakyme.');
  const remaining = line.kiekis - line.gautas_kiekis;
  const count_ = toInt(body.count, 'Gautas kiekis');
  if (count_ < 1 || count_ > remaining) fail(422, `Gauti galima ${remaining} vnt. (užsakyta ${line.kiekis}, jau gauta ${line.gautas_kiekis}).`);
  const location = reqStr(body, 'location', 'Vieta', 120);
  const serials = parseSerials(body.serials, count_);
  const ids = createUnits(user, line.kategorija_id, line.aprašymas, location, count_, serials, line.id, po.numeris);
  run('UPDATE PirkimoPozicija SET gautas_kiekis = gautas_kiekis + ? WHERE id = ?', count_, line.id);
  const open = count('SELECT COUNT(*) AS c FROM PirkimoPozicija WHERE užsakymas_id = ? AND gautas_kiekis < kiekis', po.id);
  const status = open === 0 ? 'GAUTAS' : 'DALINAI_GAUTAS';
  run('UPDATE PirkimoUžsakymas SET būsena = ? WHERE id = ?', status, po.id);
  audit('REGISTRUOTA', { user, type: 'pirkimas', id: po.id, details: `${count_} vnt. gavimas` });
  return new Reply(201, { ids, status });
});

// ---- sąskaitos (FR26)
route('GET', '/api/invoices', ({ user }) => {
  needRole(user, ROLE.FIN, ROLE.DIR);
  return { items: all(`${D.INVOICE_SQL} ORDER BY s.rowid DESC`) };
});

route('POST', '/api/invoices', ({ user, body }) => {
  needRole(user, ROLE.FIN);
  const supplier = mustGet('Tiekėjas', idOf(body.supplier_id, 'Tiekėjas'), 'Tiekėjas nerastas.');
  const number = reqStr(body, 'number', 'Sąskaitos numeris', 64);
  const date = reqDate(body, 'invoice_date', 'Sąskaitos data');
  const amount = eurToCents(body.amount_eur, 'Suma (EUR)');
  let poId = null;
  if (body.purchase_order_id) poId = mustGet('PirkimoUžsakymas', idOf(body.purchase_order_id, 'Užsakymas'), 'Užsakymas nerastas.').id;
  if (count('SELECT COUNT(*) AS c FROM Sąskaita WHERE tiekėjas_id = ? AND numeris = ?', supplier.id, number) > 0) {
    fail(409, 'Tokia sąskaita šiam tiekėjui jau įregistruota.');
  }
  const id = uuid();
  run(`INSERT INTO Sąskaita (id, tiekėjas_id, užsakymas_id, numeris, data, suma, apmokėjimo_būsena, apmokėjimo_data)
       VALUES (?, ?, ?, ?, ?, ?, 'NEAPMOKETA', NULL)`, id, supplier.id, poId, number, date, amount);
  audit('SUKURTA', { user, type: 'saskaita', id, details: number });
  return new Reply(201, { id });
});

route('POST', '/api/invoices/:id/pay', ({ user, params, body }) => {
  needRole(user, ROLE.FIN);
  const inv = mustGet('Sąskaita', idOf(params.id), 'Sąskaita nerasta.');
  if (inv.apmokėjimo_būsena !== 'NEAPMOKETA') fail(409, 'Sąskaita jau apmokėta.');
  const paid = reqDate(body, 'paid_date', 'Apmokėjimo data');
  run("UPDATE Sąskaita SET apmokėjimo_būsena = 'APMOKETA', apmokėjimo_data = ? WHERE id = ?", paid, inv.id);
  audit('APMOKETA', { user, type: 'saskaita', id: inv.id, details: inv.numeris });
  return { ok: true };
});

// ---- atsakomybės (FR28)
route('GET', '/api/responsibilities', ({ user }) => {
  needRole(user, ROLE.DIR);
  return { items: all(`${D.RESP_SQL} ORDER BY a.rowid DESC`).map(respView) };
});

route('POST', '/api/responsibilities', ({ user, body }) => {
  needRole(user, ROLE.DIR);
  const u = userById(idOf(body.user_id, 'Darbuotojas'));
  if (!u || !u.active || u.role !== ROLE.RESP) fail(422, 'Atsakomybę galima priskirti tik aktyviam atsakingo asmens rolės vartotojui.');
  const scopeRaw = body.scope;
  if (!['padalinys', 'visa_sritis'].includes(scopeRaw)) fail(422, 'Pasirinkite atsakomybės sritį.');
  const scope = scopeRaw === 'padalinys' ? 'PADALINYS' : 'VISA_SRITIS';
  const depId = scope === 'PADALINYS' ? mustGet('Padalinys', idOf(body.department_id, 'Padalinys'), 'Padalinys nerastas.').id : null;
  const from = reqDate(body, 'valid_from', 'Galioja nuo');
  const to = reqDate(body, 'valid_to', 'Galioja iki', false);
  if (to && to <= from) fail(422, 'Galiojimo pabaiga turi būti vėlesnė už pradžią.');
  if (count(`SELECT COUNT(*) AS c FROM AtsakomybėsPaskyrimas
      WHERE apimtis = ? AND IFNULL(padalinys_id, '') = IFNULL(?, '') AND pradžia <= ? AND (pabaiga IS NULL OR pabaiga >= ?)`,
  scope, depId, to || '9999-12-31', from) > 0) {
    fail(409, 'Tos pačios srities paskyrimai persidengia.');
  }
  const id = uuid();
  run(`INSERT INTO AtsakomybėsPaskyrimas (id, darbuotojas_id, apimtis, padalinys_id, pradžia, pabaiga, tvirtintojas_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`, id, u.id, scope, depId, from, to, user.id);
  audit('SUKURTA', { user, type: 'atsakomybe', id, details: u.username });
  return new Reply(201, { id });
});

route('POST', '/api/responsibilities/:id/end', ({ user, params, body }) => {
  needRole(user, ROLE.DIR);
  const r = mustGet('AtsakomybėsPaskyrimas', idOf(params.id), 'Paskyrimas nerastas.');
  const end = reqDate(body, 'valid_to', 'Galioja iki', false) || vilniusToday();
  if (end < r.pradžia) fail(422, 'Pabaigos data negali būti ankstesnė už pradžią.');
  run('UPDATE AtsakomybėsPaskyrimas SET pabaiga = ? WHERE id = ?', end, r.id);
  audit('KEISTA', { user, type: 'atsakomybe', id: r.id, details: `galioja iki ${end}` });
  return { ok: true };
});

// ---- ataskaitos (FR18, FR19, FR20)
function deptFilter(user, q) {
  if (user.role === ROLE.HEAD) return user.department_id;
  return q.department_id ? idOf(q.department_id, 'Padalinys') : null;
}

route('GET', '/api/reports/assigned', ({ user, query }) => {
  needRole(user, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  const day = reqDate(query, 'date', 'Data', false) || vilniusToday();
  const end = localMidnight(addDays(day, 1));
  const dep = deptFilter(user, query);
  const items = new Map(all(D.ITEM_SQL).map(r => [r.id, r]));
  const last = new Map();   // paskutinis judėjimas kiekvienam vienetui iki pasirinktos dienos pabaigos
  for (const m of all(`${D.MOVEMENT_SQL} WHERE m.laikas < ? ORDER BY m.laikas, m.rowid`, isoOf(end))) {
    last.set(m.item_id, m);
  }
  const rows = [...last.values()]
    .filter(m => m.type === 'PERDAVIMAS')
    .map(m => {
      const it = items.get(m.item_id) || {};
      return {
        assigned_at: m.ts, document: m.document, asset_code: it.asset_code, item_name: it.name,
        category: it.category, serial_no: it.serial_no, holder_name: m.to_name,
        department_id: m.to_dept, department_name: m.to_dept_name,
      };
    })
    .filter(r => dep === null || r.department_id === dep)
    .sort((a, b) => cmp(a.asset_code, b.asset_code));
  if (query.format === 'csv') {
    audit('EKSPORTAS', { user, type: 'ataskaita', details: `priskirtas turtas ${day}` });
    return csvReply(rows.map(r => ({ ...r, assigned_at: fmtVilnius(r.assigned_at) })), ASSIGNED_CSV, 'priskirtas-turtas.csv');
  }
  return { date: day, items: rows };
});

route('GET', '/api/reports/movements', ({ user, query }) => {
  needRole(user, ROLE.HEAD, ROLE.RESP, ROLE.FIN, ROLE.DIR);
  const from = reqDate(query, 'from', 'Data nuo');
  const to = reqDate(query, 'to', 'Data iki');
  if (to < from) fail(422, '„Data iki“ negali būti ankstesnė už „Data nuo“.');
  const start = isoOf(localMidnight(from));
  const end = isoOf(localMidnight(addDays(to, 1)));   // pabaigos riba neįtraukiama (FR19)
  const dep = deptFilter(user, query);
  let views = all(`${D.MOVEMENT_SQL} WHERE m.laikas >= ? AND m.laikas < ?`, start, end);
  if (query.type) views = views.filter(m => m.type === query.type);
  if (dep !== null) views = views.filter(v => v.from_dept === dep || v.to_dept === dep);
  views.sort((a, b) => cmp(b.ts, a.ts) || b.seq - a.seq);
  const counts = {};
  for (const v of views) counts[v.type] = (counts[v.type] || 0) + 1;
  if (query.format === 'csv') {
    audit('EKSPORTAS', { user, type: 'ataskaita', details: `judėjimas ${from}–${to}` });
    return csvReply(views.map(v => ({ ...v, ts: fmtVilnius(v.ts) })), MOVE_CSV, 'judejimas.csv');
  }
  return { from, to, counts, items: views.map(({ seq, ...v }) => v) };
});

// ---- auditas ir pranešimai (PF04, FR34)
route('GET', '/api/admin/audit', ({ user, query }) => {
  needRole(user, ROLE.ADM);
  const where = [];
  const args = [];
  if (query.from) { where.push('a.laikas >= ?'); args.push(isoOf(localMidnight(reqDate(query, 'from', 'Nuo')))); }
  if (query.to) { where.push('a.laikas < ?'); args.push(isoOf(localMidnight(addDays(reqDate(query, 'to', 'Iki'), 1)))); }
  let list = all(`SELECT a.id AS id, a.laikas AS ts, p.prisijungimas AS username, a.veiksmas AS action,
      a.objekto_tipas AS object_type, a.objekto_id AS object_id, a.rezultatas AS result, a.detalės AS details
    FROM AuditoĮrašas a LEFT JOIN Paskyra p ON p.id = a.paskyra_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.rowid DESC`, ...args);
  if (query.q) {
    const s = query.q.toLowerCase();
    list = list.filter(a => [a.username, a.action, a.object_id, a.details].some(v => String(v || '').toLowerCase().includes(s)));
  }
  return { items: list.slice(0, 500) };
});

route('GET', '/api/admin/notifications', ({ user, query }) => {
  needRole(user, ROLE.ADM);
  const items = query.status
    ? all(`${D.NOTIF_SQL} WHERE n.būsena = ? ORDER BY n.rowid DESC LIMIT 300`, query.status)
    : all(`${D.NOTIF_SQL} ORDER BY n.rowid DESC LIMIT 300`);
  const counts = { LAUKIA: 0, ISSIUSTA: 0, KLAIDA: 0 };
  for (const r of all('SELECT būsena AS s, COUNT(*) AS c FROM Pranešimas GROUP BY būsena')) counts[r.s] = Number(r.c);
  return { items, counts };
});

route('POST', '/api/admin/notifications/:id/retry', ({ user, params }) => {
  needRole(user, ROLE.ADM);
  const n = mustGet('Pranešimas', idOf(params.id), 'Pranešimas nerastas.');
  if (n.būsena !== 'KLAIDA') fail(409, 'Pakartoti galima tik nepavykusius pranešimus.');
  run("UPDATE Pranešimas SET būsena = 'LAUKIA', bandymų_skaičius = 0, kitas_bandymas = ? WHERE id = ?", nowIso(), n.id);
  audit('PAKARTOTA', { user, type: 'pranesimas', id: n.id });
  return { ok: true };
});

route('POST', '/api/admin/notifications/flush', ({ user, body }) => {
  needRole(user, ROLE.ADM);
  const r = processOutbox(flag(body.force, false));
  audit('SIUNTIMAS', { user, type: 'pranesimas', details: JSON.stringify(r) });
  return r;
});

route('GET', '/api/_health', () => ({ ok: true }), { auth: false });

module.exports = { ROUTES };
