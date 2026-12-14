-- IVIS – duomenų bazės schema (SQLite).
-- Pagrindas: docs/Duomenu-bazes-modelis-v2.drawio (24 lentelės).
-- Pirminiai raktai – UUID (TEXT). Pinigų sumos saugomos centais (sveikasis skaičius).
-- Loginiai laukai – INTEGER 0/1. Laikas – ISO UTC (YYYY-MM-DDTHH:MM:SSZ), data – YYYY-MM-DD.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS Rolė (
  id          TEXT PRIMARY KEY,
  kodas       TEXT NOT NULL UNIQUE,
  pavadinimas TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS Padalinys (
  id          TEXT PRIMARY KEY,
  kodas       TEXT NOT NULL UNIQUE,
  pavadinimas TEXT NOT NULL,
  vadovas_id  TEXT REFERENCES Darbuotojas(id),
  aktyvus     INTEGER NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1))
);

CREATE TABLE IF NOT EXISTS Darbuotojas (
  id             TEXT PRIMARY KEY,
  kodas          TEXT NOT NULL UNIQUE,
  padalinys_id   TEXT REFERENCES Padalinys(id),
  vardas_pavardė TEXT NOT NULL,
  el_paštas      TEXT,
  aktyvus        INTEGER NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1))
);

CREATE TABLE IF NOT EXISTS Paskyra (
  id                  TEXT PRIMARY KEY,
  darbuotojas_id      TEXT NOT NULL UNIQUE REFERENCES Darbuotojas(id),
  rolė_id             TEXT NOT NULL REFERENCES Rolė(id),
  prisijungimas       TEXT NOT NULL UNIQUE,
  slaptažodžio_maiša  TEXT NOT NULL,
  aktyvi              INTEGER NOT NULL DEFAULT 1 CHECK (aktyvi IN (0, 1)),
  neteisingi_bandymai INTEGER NOT NULL DEFAULT 0,
  užrakinta_iki       TEXT
);

CREATE TABLE IF NOT EXISTS AtsakomybėsPaskyrimas (
  id              TEXT PRIMARY KEY,
  darbuotojas_id  TEXT NOT NULL REFERENCES Darbuotojas(id),
  apimtis         TEXT NOT NULL CHECK (apimtis IN ('VISA_SRITIS', 'PADALINYS')),
  padalinys_id    TEXT REFERENCES Padalinys(id),
  pradžia         TEXT NOT NULL,
  pabaiga         TEXT,
  tvirtintojas_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  CHECK (apimtis = 'VISA_SRITIS' OR padalinys_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS AuditoĮrašas (
  id            TEXT PRIMARY KEY,
  paskyra_id    TEXT REFERENCES Paskyra(id),
  laikas        TEXT NOT NULL,
  veiksmas      TEXT NOT NULL,
  objekto_tipas TEXT NOT NULL,
  objekto_id    TEXT,
  rezultatas    TEXT NOT NULL,
  detalės       TEXT
);

CREATE TABLE IF NOT EXISTS Kategorija (
  id          TEXT PRIMARY KEY,
  kodas       TEXT NOT NULL UNIQUE,
  pavadinimas TEXT NOT NULL,
  aprašymas   TEXT,
  aktyvi      INTEGER NOT NULL DEFAULT 1 CHECK (aktyvi IN (0, 1))
);

CREATE TABLE IF NOT EXISTS Tiekėjas (
  id            TEXT PRIMARY KEY,
  įmonės_kodas  TEXT NOT NULL UNIQUE,
  pavadinimas   TEXT NOT NULL,
  kontaktai     TEXT,
  aktyvus       INTEGER NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1))
);

CREATE TABLE IF NOT EXISTS PriskyrimoUžklausa (
  id              TEXT PRIMARY KEY,
  numeris         TEXT NOT NULL UNIQUE,
  autorius_id     TEXT NOT NULL REFERENCES Darbuotojas(id),
  gavėjas_id      TEXT NOT NULL REFERENCES Darbuotojas(id),
  padalinys_id    TEXT NOT NULL REFERENCES Padalinys(id),
  kategorija_id   TEXT NOT NULL REFERENCES Kategorija(id),
  priežastis      TEXT NOT NULL,
  prioritetas     TEXT NOT NULL CHECK (prioritetas IN ('itprastas', 'aukstas', 'skubus')),
  būsena          TEXT NOT NULL CHECK (būsena IN ('SUKURTA', 'PATEIKTA', 'PATVIRTINTA', 'ATMESTA', 'IVYKDYTA', 'ATSAUKTA')),
  sukurta         TEXT NOT NULL,
  pateikta        TEXT,
  sprendėjas_id   TEXT REFERENCES Darbuotojas(id),
  sprendimo_laikas TEXT,
  motyvas         TEXT,
  versija         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS PirkimoUžsakymas (
  id            TEXT PRIMARY KEY,
  numeris       TEXT NOT NULL UNIQUE,
  užklausa_id   TEXT REFERENCES PriskyrimoUžklausa(id),
  iniciatorius_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  tiekėjas_id   TEXT NOT NULL REFERENCES Tiekėjas(id),
  būsena        TEXT NOT NULL CHECK (būsena IN ('RENGIAMAS', 'UZSAKYTAS', 'DALINAI_GAUTAS', 'GAUTAS', 'ATSAUKTAS')),
  sukurta       TEXT NOT NULL,
  užsakyta      TEXT
);

CREATE TABLE IF NOT EXISTS PirkimoPozicija (
  id            TEXT PRIMARY KEY,
  užsakymas_id  TEXT NOT NULL REFERENCES PirkimoUžsakymas(id),
  kategorija_id TEXT NOT NULL REFERENCES Kategorija(id),
  aprašymas     TEXT NOT NULL,
  kiekis        INTEGER NOT NULL CHECK (kiekis > 0),
  gautas_kiekis INTEGER NOT NULL DEFAULT 0,
  vieneto_kaina INTEGER NOT NULL CHECK (vieneto_kaina >= 0),
  CHECK (gautas_kiekis >= 0 AND gautas_kiekis <= kiekis)
);

CREATE TABLE IF NOT EXISTS Sąskaita (
  id                 TEXT PRIMARY KEY,
  tiekėjas_id        TEXT NOT NULL REFERENCES Tiekėjas(id),
  užsakymas_id       TEXT REFERENCES PirkimoUžsakymas(id),
  numeris            TEXT NOT NULL,
  data               TEXT NOT NULL,
  suma               INTEGER NOT NULL CHECK (suma >= 0),
  apmokėjimo_būsena  TEXT NOT NULL CHECK (apmokėjimo_būsena IN ('NEAPMOKETA', 'APMOKETA')),
  apmokėjimo_data    TEXT,
  UNIQUE (tiekėjas_id, numeris)
);

CREATE TABLE IF NOT EXISTS Dokumentas (
  id        TEXT PRIMARY KEY,
  numeris   TEXT NOT NULL UNIQUE,
  tipas     TEXT NOT NULL CHECK (tipas IN ('PERDAVIMO_AKTAS', 'GRAZINIMO_DOKUMENTAS')),
  autorius_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  sukurtas  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS DokumentoVersija (
  dokumentas_id       TEXT NOT NULL REFERENCES Dokumentas(id),
  versija             INTEGER NOT NULL,
  failo_vieta         TEXT,
  turinio_maiša       TEXT NOT NULL,
  šalių_duomenų_kopija TEXT NOT NULL,   -- JSON
  sukurta             TEXT NOT NULL,
  PRIMARY KEY (dokumentas_id, versija)
);

CREATE TABLE IF NOT EXISTS InventoriausVienetas (
  id             TEXT PRIMARY KEY,
  turto_kodas    TEXT NOT NULL UNIQUE,
  kategorija_id  TEXT NOT NULL REFERENCES Kategorija(id),
  sąskaita_id    TEXT REFERENCES Sąskaita(id),
  pozicija_id    TEXT REFERENCES PirkimoPozicija(id),
  pavadinimas    TEXT NOT NULL,
  serijinis_nr   TEXT UNIQUE,
  vieta          TEXT NOT NULL,
  būklė          TEXT NOT NULL DEFAULT 'TINKAMA',
  būsena         TEXT NOT NULL CHECK (būsena IN ('LAISVAS', 'REZERVUOTAS', 'NAUDOJAMAS', 'SUGADINTAS')),
  gavimo_data    TEXT NOT NULL,
  įsigijimo_data TEXT,
  vertė          INTEGER,
  versija        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS PerdavimoAktas (
  id                   TEXT PRIMARY KEY,
  numeris              TEXT NOT NULL UNIQUE,
  užklausa_id          TEXT NOT NULL REFERENCES PriskyrimoUžklausa(id),
  vienetas_id          TEXT NOT NULL REFERENCES InventoriausVienetas(id),
  perdavėjas_id        TEXT NOT NULL REFERENCES Darbuotojas(id),
  gavėjas_id           TEXT NOT NULL REFERENCES Darbuotojas(id),
  dokumentas_id        TEXT,
  versija              INTEGER,
  būsena               TEXT NOT NULL CHECK (būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO', 'UZBAIGTAS', 'ANULIUOTAS')),
  sukurta              TEXT NOT NULL,
  pateikta             TEXT,
  užbaigta             TEXT,
  anuliuota            TEXT,
  anuliavimo_priežastis TEXT,
  FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija)
);

CREATE TABLE IF NOT EXISTS Rezervacija (
  id               TEXT PRIMARY KEY,
  aktas_id         TEXT NOT NULL UNIQUE REFERENCES PerdavimoAktas(id),
  vienetas_id      TEXT NOT NULL REFERENCES InventoriausVienetas(id),
  rezervuotojas_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  pradžia          TEXT NOT NULL,
  pabaiga          TEXT,
  būsena           TEXT NOT NULL CHECK (būsena IN ('AKTYVI', 'ATLAISVINTA'))
);

CREATE TABLE IF NOT EXISTS Priskyrimas (
  id             TEXT PRIMARY KEY,
  vienetas_id    TEXT NOT NULL REFERENCES InventoriausVienetas(id),
  darbuotojas_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  padalinys_id   TEXT REFERENCES Padalinys(id),
  aktas_id       TEXT NOT NULL UNIQUE REFERENCES PerdavimoAktas(id),
  pradžia        TEXT NOT NULL,
  pabaiga        TEXT
);

CREATE TABLE IF NOT EXISTS GrąžinimoPrašymas (
  id               TEXT PRIMARY KEY,
  numeris          TEXT NOT NULL UNIQUE,   -- pridėta prie modelio: sistema rodo GR-numerius
  priskyrimas_id   TEXT NOT NULL REFERENCES Priskyrimas(id),
  autorius_id      TEXT NOT NULL REFERENCES Darbuotojas(id),
  priežastis       TEXT NOT NULL,
  pageidaujama_data TEXT,
  pateikta         TEXT NOT NULL,
  būsena           TEXT NOT NULL CHECK (būsena IN ('PATEIKTAS', 'PRIIMTAS')),
  versija          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS GrąžinimoDokumentas (
  id           TEXT PRIMARY KEY,
  prašymas_id  TEXT NOT NULL UNIQUE REFERENCES GrąžinimoPrašymas(id),
  priėmėjas_id TEXT NOT NULL REFERENCES Darbuotojas(id),
  dokumentas_id TEXT,
  versija      INTEGER,
  būklė        TEXT NOT NULL CHECK (būklė IN ('TINKAMA', 'SUGADINTA')),
  pastaba      TEXT,
  priimta      TEXT NOT NULL,
  FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija)
);

CREATE TABLE IF NOT EXISTS DokumentoPatvirtinimas (
  id            TEXT PRIMARY KEY,
  dokumentas_id TEXT NOT NULL,
  versija       INTEGER NOT NULL,
  šalis_id      TEXT NOT NULL REFERENCES Darbuotojas(id),
  šalies_vaidmuo TEXT NOT NULL CHECK (šalies_vaidmuo IN ('PERDAVĖJAS', 'GAVĖJAS')),
  būdas         TEXT NOT NULL CHECK (būdas IN ('SISTEMA')),
  patvirtinta   TEXT NOT NULL,
  FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija),
  UNIQUE (dokumentas_id, versija, šalies_vaidmuo)
);

CREATE TABLE IF NOT EXISTS JudėjimoĮrašas (
  id              TEXT PRIMARY KEY,
  operacijos_id   TEXT NOT NULL UNIQUE,
  vienetas_id     TEXT NOT NULL REFERENCES InventoriausVienetas(id),
  autorius_id     TEXT NOT NULL REFERENCES Darbuotojas(id),
  dokumentas_id   TEXT,
  versija         INTEGER,
  tipas           TEXT NOT NULL CHECK (tipas IN ('REGISTRAVIMAS', 'PERDAVIMAS', 'GRAZINIMAS')),
  laikas          TEXT NOT NULL,
  iš_darbuotojo_id TEXT REFERENCES Darbuotojas(id),
  į_darbuotojo_id  TEXT REFERENCES Darbuotojas(id),
  pastaba         TEXT,
  FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija)
);

CREATE TABLE IF NOT EXISTS Pranešimas (
  id               TEXT PRIMARY KEY,
  raktas           TEXT NOT NULL UNIQUE,   -- idempotencijos raktas (dubliavimui išvengti)
  operacijos_id    TEXT REFERENCES JudėjimoĮrašas(id),
  objekto_tipas    TEXT,
  objekto_id       TEXT,
  gavėjo_el_paštas TEXT NOT NULL,
  tema             TEXT NOT NULL,
  tekstas          TEXT NOT NULL,
  būsena           TEXT NOT NULL CHECK (būsena IN ('LAUKIA', 'ISSIUSTA', 'KLAIDA')),
  bandymų_skaičius INTEGER NOT NULL DEFAULT 0,
  sukurtas         TEXT NOT NULL,
  kitas_bandymas   TEXT
);

CREATE TABLE IF NOT EXISTS SiuntimoBandymas (
  pranešimas_id   TEXT NOT NULL REFERENCES Pranešimas(id),
  bandymo_nr      INTEGER NOT NULL,
  laikas          TEXT NOT NULL,
  rezultatas      TEXT NOT NULL CHECK (rezultatas IN ('OK', 'KLAIDA')),
  klaidos_tekstas TEXT,
  PRIMARY KEY (pranešimas_id, bandymo_nr)
);

-- Dalinis unikalumas (modelio „UQ* … kai būsena = …“):
-- vienas aktyvus rezervavimas vienam vienetui
CREATE UNIQUE INDEX IF NOT EXISTS ux_rezervacija_aktyvi ON Rezervacija(vienetas_id) WHERE būsena = 'AKTYVI';
-- vienas atviras (nepabaigtas) priskyrimas vienetui
CREATE UNIQUE INDEX IF NOT EXISTS ux_priskyrimas_aktyvus ON Priskyrimas(vienetas_id) WHERE pabaiga IS NULL;
-- vienas pateiktas grąžinimo prašymas priskyrimui
CREATE UNIQUE INDEX IF NOT EXISTS ux_grazinimas_atviras ON GrąžinimoPrašymas(priskyrimas_id) WHERE būsena = 'PATEIKTAS';

CREATE INDEX IF NOT EXISTS ix_judejimas_vienetas ON JudėjimoĮrašas(vienetas_id, laikas);
CREATE INDEX IF NOT EXISTS ix_judejimas_laikas ON JudėjimoĮrašas(laikas);
CREATE INDEX IF NOT EXISTS ix_audit_laikas ON AuditoĮrašas(laikas);
