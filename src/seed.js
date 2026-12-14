'use strict';
/** Demo duomenys. Įkeliami tik tuščią duomenų bazę (pirmą kartą paleidus). */
const { ROLE } = require('./config');
const { count, get, run, nextNumber, audit, tx } = require('./db');
const { uuid, nowIso, hashPassword } = require('./util');
const { createUnits, insertMovement, snapshotVersion } = require('./domain');

function seed() {
  const ts = nowIso();
  const roles = {};
  for (const [kodas, pavadinimas] of [
    [ROLE.EMP, 'Darbuotojas'], [ROLE.HEAD, 'Padalinio vadovas'], [ROLE.RESP, 'Atsakingas asmuo'],
    [ROLE.FIN, 'Finansų skyrius'], [ROLE.DIR, 'Generalinis direktorius'], [ROLE.ADM, 'Administratorius'],
  ]) {
    roles[kodas] = uuid();
    run('INSERT INTO Rolė (id, kodas, pavadinimas) VALUES (?, ?, ?)', roles[kodas], kodas, pavadinimas);
  }

  const dep = (code, name) => {
    const id = uuid();
    run('INSERT INTO Padalinys (id, kodas, pavadinimas, vadovas_id, aktyvus) VALUES (?, ?, ?, NULL, 1)', id, code, name);
    return id;
  };
  const IT = dep('IT', 'Informacinių technologijų skyrius');
  const ADM = dep('ADM', 'Administracija');
  const FIN = dep('FIN', 'Finansų skyrius');

  const pw = hashPassword('demo1234');   // tik prototipui – demo paskyros
  const usr = (username, fullName, role, depId) => {
    const id = uuid();
    run('INSERT INTO Darbuotojas (id, kodas, padalinys_id, vardas_pavardė, el_paštas, aktyvus) VALUES (?, ?, ?, ?, ?, 1)',
      id, nextNumber('Darbuotojas', 'kodas', 'DRB-', 4), depId, fullName, `${username}@example.lt`);
    run(`INSERT INTO Paskyra (id, darbuotojas_id, rolė_id, prisijungimas, slaptažodžio_maiša, aktyvi, neteisingi_bandymai, užrakinta_iki)
         VALUES (?, ?, ?, ?, ?, 1, 0, NULL)`, uuid(), id, roles[role], username, pw);
    return id;
  };
  const U = {
    admin: usr('admin', 'Sistemos administratorius', ROLE.ADM, ADM),
    dir: usr('direktorius', 'Generalinis direktorius', ROLE.DIR, ADM),
    head: usr('vadovas', 'Padalinio vadovas', ROLE.HEAD, IT),
    resp: usr('atsakingas', 'Atsakingas asmuo', ROLE.RESP, ADM),
    fin: usr('finansai', 'Finansų skyriaus specialistas', ROLE.FIN, FIN),
    emp1: usr('darbuotojas1', 'Darbuotojas Vienas', ROLE.EMP, IT),
    emp2: usr('darbuotojas2', 'Darbuotojas Du', ROLE.EMP, IT),
  };
  run('UPDATE Padalinys SET vadovas_id = ? WHERE id = ?', U.head, IT);
  run(`INSERT INTO AtsakomybėsPaskyrimas (id, darbuotojas_id, apimtis, padalinys_id, pradžia, pabaiga, tvirtintojas_id)
       VALUES (?, ?, 'VISA_SRITIS', NULL, '2020-01-01', NULL, ?)`, uuid(), U.resp, U.dir);

  const cat = {};
  for (const [kodas, pavadinimas, aprašymas] of [
    ['KOMP', 'Kompiuteriai', 'Nešiojamieji ir stacionarūs kompiuteriai'],
    ['MON', 'Monitoriai', 'Ekranai'],
    ['PER', 'Periferija', 'Klaviatūros, pelės, ausinės'],
    ['TEL', 'Mobilieji įrenginiai', 'Telefonai ir planšetės'],
  ]) {
    cat[kodas] = uuid();
    run('INSERT INTO Kategorija (id, kodas, pavadinimas, aprašymas, aktyvi) VALUES (?, ?, ?, ?, 1)', cat[kodas], kodas, pavadinimas, aprašymas);
  }
  run('INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)',
    uuid(), '100000001', 'Demo tiekėjas UAB', 'demo@tiekejas.example');
  run('INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)',
    uuid(), '100000002', 'Pavyzdinis prekeivis UAB', 'pardavimai@prekeivis.example');

  // Pavyzdiniai vienetai: 2 laisvi nešiojamieji, 2 laisvi monitoriai, 1 naudojamas (darbuotojas1)
  const actor = { id: U.resp };
  createUnits(actor, cat.KOMP, 'Nešiojamasis kompiuteris', 'IT skyrius / 204 kab.', 2, null, null, null);
  createUnits(actor, cat.MON, 'Monitorius 24 col.', 'IT skyrius / sandėlis', 2, null, null, null);
  const [assigned] = createUnits(actor, cat.KOMP, 'Nešiojamasis kompiuteris', 'IT skyrius / 204 kab.', 1, ['SN-DEMO-0001'], null, null);
  // Perdavimas turi būti po registravimo (kitaip ataskaita rodytų registravimą kaip paskutinį judėjimą).
  seedAssignment(assigned, { head: U.head, resp: U.resp, emp: U.emp1, dept: IT, cat: cat.KOMP, ts: nowIso() });

  audit('PRADINIAI_DUOMENYS', { username: 'sistema', details: 'demo duomenys įkelti' });
}

/** Užbaigtas perdavimas: užklausa → aktas → dokumentas → patvirtinimai → priskyrimas. */
function seedAssignment(itemId, p) {
  const rqId = uuid();
  const rqNumber = nextNumber('PriskyrimoUžklausa', 'numeris', 'UZK-', 4);
  run(`INSERT INTO PriskyrimoUžklausa (id, numeris, autorius_id, gavėjas_id, padalinys_id, kategorija_id, priežastis,
         prioritetas, būsena, sukurta, pateikta, sprendėjas_id, sprendimo_laikas, motyvas, versija)
       VALUES (?, ?, ?, ?, ?, ?, 'Demo: pirmasis priskyrimas', 'itprastas', 'IVYKDYTA', ?, ?, ?, ?, NULL, 1)`,
  rqId, rqNumber, p.head, p.emp, p.dept, p.cat, p.ts, p.ts, p.resp, p.ts);

  const actNumber = nextNumber('PerdavimoAktas', 'numeris', 'AKT-', 4);
  const docId = uuid();
  run('INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, ?, ?, ?)',
    docId, actNumber, 'PERDAVIMO_AKTAS', p.resp, p.ts);
  const it = get('SELECT turto_kodas, pavadinimas, serijinis_nr FROM InventoriausVienetas WHERE id = ?', itemId);
  snapshotVersion(docId, actNumber, { aktas: actNumber, užklausa: rqNumber, turto_kodas: it.turto_kodas,
    pavadinimas: it.pavadinimas, serijinis_nr: it.serijinis_nr }, p.ts);

  const actId = uuid();
  run(`INSERT INTO PerdavimoAktas (id, numeris, užklausa_id, vienetas_id, perdavėjas_id, gavėjas_id, dokumentas_id, versija,
         būsena, sukurta, pateikta, užbaigta, anuliuota, anuliavimo_priežastis)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'UZBAIGTAS', ?, ?, ?, NULL, NULL)`,
  actId, actNumber, rqId, itemId, p.resp, p.emp, docId, p.ts, p.ts, p.ts);
  run(`INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta)
       VALUES (?, ?, 1, ?, 'PERDAVĖJAS', 'SISTEMA', ?)`, uuid(), docId, p.resp, p.ts);
  run(`INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta)
       VALUES (?, ?, 1, ?, 'GAVĖJAS', 'SISTEMA', ?)`, uuid(), docId, p.emp, p.ts);
  run(`INSERT INTO Rezervacija (id, aktas_id, vienetas_id, rezervuotojas_id, pradžia, pabaiga, būsena)
       VALUES (?, ?, ?, ?, ?, ?, 'ATLAISVINTA')`, uuid(), actId, itemId, p.resp, p.ts, p.ts);
  run(`INSERT INTO Priskyrimas (id, vienetas_id, darbuotojas_id, padalinys_id, aktas_id, pradžia, pabaiga)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`, uuid(), itemId, p.emp, p.dept, actId, p.ts);
  run("UPDATE InventoriausVienetas SET būsena = 'NAUDOJAMAS', versija = versija + 1 WHERE id = ?", itemId);
  insertMovement({ type: 'PERDAVIMAS', itemId, actorId: p.resp, ts: p.ts, fromId: p.resp, toId: p.emp,
    docId, docVersion: 1, note: 'Demo duomenys' });
}

/** Įkelia demo duomenis, jei duomenų bazė tuščia. Grąžina true, jei įkėlė. */
function seedIfEmpty() {
  if (count('SELECT COUNT(*) AS c FROM Darbuotojas') > 0) return false;
  tx(seed);
  return true;
}

module.exports = { seedIfEmpty };
