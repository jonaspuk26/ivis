'use strict';
/** Domeno logika: sesijos, teisės, SQL rodiniai ir veiksmai (rezervavimas, perdavimas, grąžinimas). */
const crypto = require('node:crypto');
const { ROLE, SESSION_IDLE_MS, BASE_URL } = require('./config');
const { all, get, run, count, nextNumber, audit } = require('./db');
const { enqueueMail } = require('./mail');
const { fail, nowIso, vilniusToday, uuid, idOf, cmp } = require('./util');

// ---------------------------------------------------------------- sesijos (NS06)
const SESSIONS = new Map();   // token -> { uid, last }

function openSession(uid) {
  const token = crypto.randomBytes(24).toString('hex');
  SESSIONS.set(token, { uid, last: Date.now() });
  return token;
}
function closeSession(token) { SESSIONS.delete(token); }
function dropSessions(uid) {
  for (const [t, s] of SESSIONS) if (s.uid === uid) SESSIONS.delete(t);
}

// ---------------------------------------------------------------- vartotojai
const USER_SQL = `SELECT d.id AS id, d.kodas AS code, d.vardas_pavardė AS full_name, d.el_paštas AS email,
    d.padalinys_id AS department_id, dep.pavadinimas AS department_name, d.aktyvus AS emp_active,
    p.id AS paskyra_id, p.prisijungimas AS username, p.aktyvi AS acc_active, p.slaptažodžio_maiša AS password_hash,
    p.neteisingi_bandymai AS failed_logins, p.užrakinta_iki AS locked_until, r.kodas AS role
  FROM Darbuotojas d
  LEFT JOIN Paskyra p ON p.darbuotojas_id = d.id
  LEFT JOIN Rolė r ON r.id = p.rolė_id
  LEFT JOIN Padalinys dep ON dep.id = d.padalinys_id`;

function toUser(row) {
  if (!row) return null;
  return {
    id: row.id, code: row.code, full_name: row.full_name, email: row.email,
    username: row.username, paskyra_id: row.paskyra_id, role: row.role,
    department_id: row.department_id, department_name: row.department_name,
    active: Boolean(row.emp_active) && Boolean(row.acc_active),
    password_hash: row.password_hash, failed_logins: Number(row.failed_logins || 0), locked_until: row.locked_until,
  };
}
const userById = id => toUser(get(`${USER_SQL} WHERE d.id = ?`, id));
const userByUsername = name => toUser(get(`${USER_SQL} WHERE p.prisijungimas = ?`, name));
const activeUsers = () => all(`${USER_SQL} WHERE d.aktyvus = 1 AND p.aktyvi = 1`).map(toUser);
const activeUsersWithRole = role => all(`${USER_SQL} WHERE d.aktyvus = 1 AND p.aktyvi = 1 AND r.kodas = ?`, role).map(toUser);
const nameOf = id => {
  if (!id) return null;
  const r = get('SELECT vardas_pavardė AS n FROM Darbuotojas WHERE id = ?', id);
  return r ? r.n : null;
};
const deptName = id => {
  if (!id) return null;
  const r = get('SELECT pavadinimas AS n FROM Padalinys WHERE id = ?', id);
  return r ? r.n : null;
};
const addr = u => u.email || u.username;
const roleId = kodas => get('SELECT id FROM Rolė WHERE kodas = ?', kodas).id;
const pubUser = u => ({
  id: u.id, username: u.username, full_name: u.full_name, email: u.email, role: u.role,
  department_id: u.department_id, department_name: u.department_name, active: !!u.active,
});

function departmentOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const id = idOf(v, 'Padalinys');
  if (!get('SELECT 1 AS x FROM Padalinys WHERE id = ?', id)) fail(422, 'Padalinys nerastas.');
  return id;
}

// ---------------------------------------------------------------- teisės
/** Sesijos vartotojas. Tikrinama, ar paskyra dar aktyvi ir sesija nepasibaigusi. */
function sessionUser(token) {
  if (!token || !SESSIONS.has(token)) fail(401, 'Prisijunkite, kad galėtumėte naudoti sistemą.');
  const s = SESSIONS.get(token);
  if (Date.now() - s.last > SESSION_IDLE_MS) {
    SESSIONS.delete(token);
    fail(401, 'Sesija baigėsi dėl neveiklumo. Prisijunkite iš naujo.');
  }
  s.last = Date.now();
  const u = userById(s.uid);
  if (!u || !u.active) {
    SESSIONS.delete(token);
    fail(401, 'Paskyra užblokuota arba nebegalioja.');
  }
  return u;
}
function needRole(user, ...roles) {
  if (!roles.includes(user.role)) fail(403, 'Neturite teisės atlikti šio veiksmo.');
}
function isResponsible(uid) {
  const today = vilniusToday();
  return count(
    `SELECT COUNT(*) AS c FROM AtsakomybėsPaskyrimas
     WHERE darbuotojas_id = ? AND pradžia <= ? AND (pabaiga IS NULL OR pabaiga >= ?)`,
    uid, today, today,
  ) > 0;
}
function needResponsible(user) {
  needRole(user, ROLE.RESP);
  if (!isResponsible(user.id)) fail(403, 'Atsakingo asmens paskyrimas nenustatytas arba nebegalioja. Kreipkitės į generalinį direktorių.');
}

// Matomumas (rodiniai jau turi padalinio ir naudotojo laukus, todėl tikrinama JS pusėje)
function itemVisible(user, v) {
  switch (user.role) {
    case ROLE.EMP: return v.holder_id === user.id;
    case ROLE.HEAD: return !!v.holder_id && v.department_id === user.department_id;
    case ROLE.RESP: case ROLE.FIN: case ROLE.DIR: return true;
    default: return false;
  }
}
function requestVisible(user, v) {
  switch (user.role) {
    case ROLE.HEAD: return v.department_id === user.department_id;
    case ROLE.RESP: case ROLE.FIN: case ROLE.DIR: return true;
    default: return false;
  }
}
function actVisible(user, v) {
  switch (user.role) {
    case ROLE.EMP: return v.recipient_id === user.id;
    case ROLE.HEAD: return v.department_id === user.department_id;
    case ROLE.RESP: case ROLE.FIN: case ROLE.DIR: return true;
    default: return false;
  }
}
function returnVisible(user, v) {
  switch (user.role) {
    case ROLE.EMP: return v.requester_id === user.id;
    case ROLE.HEAD: return v.requester_dept === user.department_id;
    case ROLE.RESP: case ROLE.FIN: case ROLE.DIR: return true;
    default: return false;
  }
}

// ---------------------------------------------------------------- pagalbinės paieškos
/** Įrašas pagal id arba 404. Lentelės pavadinimas – tik iš kodo, ne iš vartotojo. */
function mustGet(table, id, msg = 'Įrašas nerastas.') {
  const r = get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!r) fail(404, msg);
  return r;
}
function activeCategory(v) {
  const c = mustGet('Kategorija', idOf(v, 'Kategorija'), 'Kategorija nerasta.');
  if (!c.aktyvi) fail(422, 'Pasirinkta kategorija neaktyvi.');
  return c;
}
function activeSupplier(v) {
  const s = mustGet('Tiekėjas', idOf(v, 'Tiekėjas'), 'Tiekėjas nerastas.');
  if (!s.aktyvus) fail(422, 'Pasirinktas tiekėjas neaktyvus.');
  return s;
}
function getRecipient(user, v) {
  const u = userById(idOf(v, 'Gavėjas'));
  if (!u || !u.active || u.role !== ROLE.EMP) fail(422, 'Gavėjas turi būti aktyvus darbuotojas.');
  if (u.department_id !== user.department_id) fail(422, 'Gavėjas turi būti jūsų padalinio darbuotojas.');
  return u;
}

// ---------------------------------------------------------------- SQL rodiniai
const ITEM_SQL = `SELECT i.id AS id, i.turto_kodas AS asset_code, i.pavadinimas AS name, i.serijinis_nr AS serial_no,
    i.vieta AS location, i.būsena AS status, i.kategorija_id AS category_id, k.pavadinimas AS category,
    pr.darbuotojas_id AS holder_id, hd.vardas_pavardė AS holder_name,
    hd.padalinys_id AS department_id, hdp.pavadinimas AS department_name,
    i.įsigijimo_data AS acquired_on, i.vertė AS value_cents, i.sąskaita_id AS invoice_id,
    rz.aktas_id AS reserved_act_id, i.gavimo_data AS created_at, i.pozicija_id AS purchase_line_id,
    i.būklė AS condition
  FROM InventoriausVienetas i
  JOIN Kategorija k ON k.id = i.kategorija_id
  LEFT JOIN Priskyrimas pr ON pr.vienetas_id = i.id AND pr.pabaiga IS NULL
  LEFT JOIN Darbuotojas hd ON hd.id = pr.darbuotojas_id
  LEFT JOIN Padalinys hdp ON hdp.id = hd.padalinys_id
  LEFT JOIN Rezervacija rz ON rz.vienetas_id = i.id AND rz.būsena = 'AKTYVI'`;

const MOVEMENT_SQL = `SELECT m.id AS id, m.rowid AS seq, m.laikas AS ts, m.tipas AS type, m.vienetas_id AS item_id,
    i.turto_kodas AS asset_code, i.pavadinimas AS item_name, dk.numeris AS document, m.pastaba AS note,
    fr.vardas_pavardė AS from_name, fr.padalinys_id AS from_dept,
    tt.vardas_pavardė AS to_name, tt.padalinys_id AS to_dept, tdp.pavadinimas AS to_dept_name,
    ac.vardas_pavardė AS actor_name
  FROM JudėjimoĮrašas m
  JOIN InventoriausVienetas i ON i.id = m.vienetas_id
  JOIN Darbuotojas ac ON ac.id = m.autorius_id
  LEFT JOIN Darbuotojas fr ON fr.id = m.iš_darbuotojo_id
  LEFT JOIN Darbuotojas tt ON tt.id = m.į_darbuotojo_id
  LEFT JOIN Padalinys tdp ON tdp.id = tt.padalinys_id
  LEFT JOIN Dokumentas dk ON dk.id = m.dokumentas_id`;

const REQUEST_SQL = `SELECT r.id AS id, r.numeris AS number, r.priežastis AS reason, r.prioritetas AS priority,
    r.būsena AS status, r.versija AS version, r.autorius_id AS author_id, au.vardas_pavardė AS author_name,
    r.gavėjas_id AS recipient_id, gv.vardas_pavardė AS recipient_name,
    r.padalinys_id AS department_id, dp.pavadinimas AS department_name,
    r.kategorija_id AS category_id, k.pavadinimas AS category_name, r.sukurta AS created_at,
    r.pateikta AS submitted_at, r.sprendimo_laikas AS decided_at, r.sprendėjas_id AS decided_by,
    sp.vardas_pavardė AS decided_by_name, r.motyvas AS decision_reason
  FROM PriskyrimoUžklausa r
  JOIN Darbuotojas au ON au.id = r.autorius_id
  JOIN Darbuotojas gv ON gv.id = r.gavėjas_id
  JOIN Padalinys dp ON dp.id = r.padalinys_id
  JOIN Kategorija k ON k.id = r.kategorija_id
  LEFT JOIN Darbuotojas sp ON sp.id = r.sprendėjas_id`;

const ACT_SQL = `SELECT a.id AS id, a.numeris AS number, a.būsena AS status, a.užklausa_id AS request_id,
    rq.numeris AS request_number, rq.padalinys_id AS department_id,
    a.vienetas_id AS item_id, i.turto_kodas AS asset_code, i.pavadinimas AS item_name, i.serijinis_nr AS serial_no,
    a.perdavėjas_id AS issuer_id, iss.vardas_pavardė AS issuer_name,
    a.gavėjas_id AS recipient_id, rc.vardas_pavardė AS recipient_name,
    a.sukurta AS created_at, a.pateikta AS sent_at, a.užbaigta AS completed_at,
    a.anuliuota AS cancelled_at, a.anuliavimo_priežastis AS cancel_reason,
    a.dokumentas_id AS doc_id, a.versija AS doc_version
  FROM PerdavimoAktas a
  JOIN PriskyrimoUžklausa rq ON rq.id = a.užklausa_id
  JOIN InventoriausVienetas i ON i.id = a.vienetas_id
  JOIN Darbuotojas iss ON iss.id = a.perdavėjas_id
  JOIN Darbuotojas rc ON rc.id = a.gavėjas_id`;

const RETURN_SQL = `SELECT g.id AS id, g.numeris AS number, pr.vienetas_id AS item_id, i.turto_kodas AS asset_code,
    i.pavadinimas AS item_name, g.autorius_id AS requester_id, au.vardas_pavardė AS requester_name,
    au.padalinys_id AS requester_dept, g.priežastis AS reason, g.pageidaujama_data AS desired_date,
    g.būsena AS status, g.pateikta AS created_at, gd.priėmėjas_id AS received_by,
    pn.vardas_pavardė AS received_by_name, gd.priimta AS received_at,
    gd.būklė AS condition_raw, gd.pastaba AS remark, g.versija AS version
  FROM GrąžinimoPrašymas g
  JOIN Priskyrimas pr ON pr.id = g.priskyrimas_id
  JOIN InventoriausVienetas i ON i.id = pr.vienetas_id
  JOIN Darbuotojas au ON au.id = g.autorius_id
  LEFT JOIN GrąžinimoDokumentas gd ON gd.prašymas_id = g.id
  LEFT JOIN Darbuotojas pn ON pn.id = gd.priėmėjas_id`;

const PO_SQL = `SELECT p.id AS id, p.numeris AS number, p.būsena AS status, p.užklausa_id AS request_id,
    rq.numeris AS request_number, p.tiekėjas_id AS supplier_id, s.pavadinimas AS supplier_name,
    p.sukurta AS created_at, p.užsakyta AS ordered_at, p.iniciatorius_id AS created_by
  FROM PirkimoUžsakymas p
  JOIN Tiekėjas s ON s.id = p.tiekėjas_id
  LEFT JOIN PriskyrimoUžklausa rq ON rq.id = p.užklausa_id`;

const INVOICE_SQL = `SELECT s.id AS id, s.numeris AS number, s.data AS invoice_date, s.suma AS amount_cents,
    s.apmokėjimo_būsena AS payment_status, s.apmokėjimo_data AS paid_date,
    s.tiekėjas_id AS supplier_id, t.pavadinimas AS supplier_name,
    s.užsakymas_id AS purchase_order_id, po.numeris AS order_number
  FROM Sąskaita s
  JOIN Tiekėjas t ON t.id = s.tiekėjas_id
  LEFT JOIN PirkimoUžsakymas po ON po.id = s.užsakymas_id`;

const RESP_SQL = `SELECT a.id AS id, a.darbuotojas_id AS user_id, d.vardas_pavardė AS user_name,
    a.apimtis AS scope_raw, a.padalinys_id AS department_id, dp.pavadinimas AS department_name,
    a.pradžia AS valid_from, a.pabaiga AS valid_to, t.vardas_pavardė AS assigned_by_name
  FROM AtsakomybėsPaskyrimas a
  JOIN Darbuotojas d ON d.id = a.darbuotojas_id
  LEFT JOIN Padalinys dp ON dp.id = a.padalinys_id
  LEFT JOIN Darbuotojas t ON t.id = a.tvirtintojas_id`;

const NOTIF_SQL = `SELECT n.id AS id, n.raktas AS op_id, n.gavėjo_el_paštas AS recipient, n.tema AS subject,
    n.tekstas AS body, n.būsena AS status, n.bandymų_skaičius AS attempts, n.sukurtas AS created_at,
    n.kitas_bandymas AS next_try_at,
    (SELECT s.laikas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id AND s.rezultatas = 'OK'
       ORDER BY s.bandymo_nr DESC LIMIT 1) AS sent_at,
    (SELECT s.klaidos_tekstas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id
       ORDER BY s.bandymo_nr DESC LIMIT 1) AS last_error
  FROM Pranešimas n`;

// Vaizdai: SQL jau grąžina galutinius laukus, čia tik papildomi/pakeisti
function actView(r) {
  const { doc_id, doc_version, ...rest } = r;
  const confirmations = doc_id
    ? all(
      `SELECT p.šalies_vaidmuo AS party, p.šalis_id AS user_id, d.vardas_pavardė AS user_name, p.patvirtinta AS confirmed_at
       FROM DokumentoPatvirtinimas p JOIN Darbuotojas d ON d.id = p.šalis_id
       WHERE p.dokumentas_id = ? AND p.versija = ? ORDER BY p.patvirtinta`,
      doc_id, doc_version,
    ).map(c => ({
      party: c.party === 'PERDAVĖJAS' ? 'perdavejas' : 'gavejas',
      user_id: c.user_id, user_name: c.user_name, confirmed_at: c.confirmed_at,
    }))
    : [];
  return { ...rest, confirmations };
}
function returnView(r) {
  const { condition_raw, ...rest } = r;
  return { ...rest, condition: condition_raw ? String(condition_raw).toLowerCase() : null };
}
function respView(r) {
  const { scope_raw, ...rest } = r;
  return { ...rest, scope: String(scope_raw).toLowerCase() };
}
function poView(r) {
  const t = get(
    `SELECT COALESCE(SUM(kiekis), 0) AS q, COALESCE(SUM(gautas_kiekis), 0) AS g,
            COALESCE(SUM(kiekis * vieneto_kaina), 0) AS total
     FROM PirkimoPozicija WHERE užsakymas_id = ?`, r.id,
  );
  return { ...r, qty_ordered: Number(t.q), qty_received: Number(t.g), total_cents: Number(t.total) };
}
function confirmedFor(act, party) {
  return count(
    'SELECT COUNT(*) AS c FROM DokumentoPatvirtinimas WHERE dokumentas_id = ? AND versija = ? AND šalies_vaidmuo = ?',
    act.dokumentas_id, act.versija, party,
  ) > 0;
}

// ---------------------------------------------------------------- domeno veiksmai
function insertMovement(m) {
  run(
    `INSERT INTO JudėjimoĮrašas (id, operacijos_id, vienetas_id, autorius_id, dokumentas_id, versija, tipas, laikas,
       iš_darbuotojo_id, į_darbuotojo_id, pastaba)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(), uuid(), m.itemId, m.actorId, m.docId || null, m.docVersion || null, m.type, m.ts,
    m.fromId || null, m.toId || null, m.note || null,
  );
}

/** Sukuria vienetus (FR16). Kiekvienas vienetas – atskiras įrašas su savo turto kodu. */
function createUnits(actor, categoryId, name, location, count, serials, lineId, docNumber) {
  const ts = nowIso();
  const today = vilniusToday();
  const ids = [];
  for (let i = 0; i < count; i++) {
    const serial = serials && serials[i] ? serials[i] : null;
    if (serial && get('SELECT 1 AS x FROM InventoriausVienetas WHERE serijinis_nr = ?', serial)) {
      fail(409, `Serijinis numeris „${serial}“ jau yra sistemoje.`);
    }
    const id = uuid();
    const code = nextNumber('InventoriausVienetas', 'turto_kodas', 'INV-', 5);
    run(
      `INSERT INTO InventoriausVienetas (id, turto_kodas, kategorija_id, sąskaita_id, pozicija_id, pavadinimas,
         serijinis_nr, vieta, būklė, būsena, gavimo_data, įsigijimo_data, vertė, versija)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'TINKAMA', 'LAISVAS', ?, NULL, NULL, 1)`,
      id, code, categoryId, lineId || null, name, serial, location, today,
    );
    insertMovement({
      type: 'REGISTRAVIMAS', itemId: id, actorId: actor.id, ts,
      note: `Įregistruota gavus inventorių${docNumber ? ' (' + docNumber + ')' : ''}`,
    });
    ids.push(id);
  }
  return ids;
}

/** Perdavimas užbaigiamas, kai abi šalys patvirtino (FR11). Vykdoma transakcijoje. */
function completeAct(actId, actor) {
  const act = mustGet('PerdavimoAktas', actId, 'Perdavimo aktas nerastas.');
  const rez = get("SELECT * FROM Rezervacija WHERE aktas_id = ? AND būsena = 'AKTYVI'", actId);
  const it = mustGet('InventoriausVienetas', act.vienetas_id);
  if (!rez || it.būsena !== 'REZERVUOTAS') {
    fail(409, 'Inventoriaus būsena pasikeitė – perdavimas nebaigtas. Peržiūrėkite aktą.');
  }
  const ts = nowIso();
  const recipient = mustGet('Darbuotojas', act.gavėjas_id);
  run("UPDATE Rezervacija SET būsena = 'ATLAISVINTA', pabaiga = ? WHERE id = ?", ts, rez.id);
  run(
    `INSERT INTO Priskyrimas (id, vienetas_id, darbuotojas_id, padalinys_id, aktas_id, pradžia, pabaiga)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    uuid(), it.id, act.gavėjas_id, recipient.padalinys_id, act.id, ts,
  );
  run("UPDATE InventoriausVienetas SET būsena = 'NAUDOJAMAS', versija = versija + 1 WHERE id = ?", it.id);
  run("UPDATE PerdavimoAktas SET būsena = 'UZBAIGTAS', užbaigta = ? WHERE id = ?", ts, act.id);
  run("UPDATE PriskyrimoUžklausa SET būsena = 'IVYKDYTA', versija = versija + 1 WHERE id = ?", act.užklausa_id);
  insertMovement({
    type: 'PERDAVIMAS', itemId: it.id, actorId: actor.id, ts,
    fromId: act.perdavėjas_id, toId: act.gavėjas_id,
    docId: act.dokumentas_id, docVersion: act.versija,
    note: 'Perdavimas patvirtintas abiejų šalių',
  });
  for (const f of activeUsersWithRole(ROLE.FIN)) {
    enqueueMail(`PERD-${act.id}-${f.id}`, addr(f), `Turto naudotojo pasikeitimas (${act.numeris})`,
      `Inventoriaus ${it.turto_kodas} naudotojas pakeistas.\nDokumentas: ${act.numeris}.\n` +
      `Sistemoje: ${BASE_URL}/#/aktai/${act.id}\n\nPranešimas sugeneruotas automatiškai. Turto sąrašas nesiunčiamas.`);
  }
  audit('UZBAIGTA', { user: actor, type: 'aktas', id: act.id, details: act.numeris });
}

function notifyEvaluators(rqId, number) {
  for (const u of activeUsersWithRole(ROLE.RESP)) {
    enqueueMail(`UZK-PATEIKTA-${rqId}-${u.id}`, addr(u), `Nauja priskyrimo užklausa ${number}`,
      `Padalinio vadovo pateikta priskyrimo užklausa ${number} laukia įvertinimo.\n` +
      `Sistemoje: ${BASE_URL}/#/uzklausos/${rqId}`);
  }
}

/** Dokumento versijos įrašas su šalių duomenų kopija ir turinio maiša. */
function snapshotVersion(docId, numeris, data, ts) {
  const json = JSON.stringify(data);
  const hash = crypto.createHash('sha256').update(json).digest('hex');
  run(
    `INSERT INTO DokumentoVersija (dokumentas_id, versija, failo_vieta, turinio_maiša, šalių_duomenų_kopija, sukurta)
     VALUES (?, 1, NULL, ?, ?, ?)`,
    docId, hash, json, ts,
  );
  return { docId, numeris };
}

module.exports = {
  ROLE, SESSIONS, openSession, closeSession, dropSessions,
  USER_SQL, toUser, userById, userByUsername, activeUsers, activeUsersWithRole, nameOf, deptName, addr, roleId, pubUser,
  departmentOrNull, sessionUser, needRole, isResponsible, needResponsible,
  itemVisible, requestVisible, actVisible, returnVisible,
  mustGet, activeCategory, activeSupplier, getRecipient,
  ITEM_SQL, MOVEMENT_SQL, REQUEST_SQL, ACT_SQL, RETURN_SQL, PO_SQL, INVOICE_SQL, RESP_SQL, NOTIF_SQL,
  actView, returnView, respView, poView, confirmedFor,
  insertMovement, createUnits, completeAct, notifyEvaluators, snapshotVersion,
  cmp,
};
