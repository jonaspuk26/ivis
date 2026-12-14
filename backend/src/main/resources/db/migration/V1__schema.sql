-- IVIS – MySQL schema (8.0.16+). Pagal D3 duomenų bazės modelį (docs/Duomenu-bazes-modelis-v2.drawio).
-- Pirminiai raktai – UUID (CHAR(36)). Pinigai – centais (BIGINT). Loginiai – TINYINT(1) 0/1.
-- Laikas – ISO UTC tekstas (YYYY-MM-DDTHH:MM:SSZ), data – YYYY-MM-DD (kaip SQLite versijoje).
-- seq – AUTO_INCREMENT eilės stulpelis (vietoj SQLite rowid), naudojamas rikiavimui pagal įvedimą.
-- Dalinis unikalumas (SQLite „WHERE …“ indeksai) realizuotas per generuojamus stulpelius + UNIQUE.

CREATE TABLE Rolė (
  id          CHAR(36) PRIMARY KEY,
  kodas       VARCHAR(64) NOT NULL UNIQUE,
  pavadinimas VARCHAR(120) NOT NULL
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Padalinys (
  id          CHAR(36) PRIMARY KEY,
  kodas       VARCHAR(16) NOT NULL UNIQUE,
  pavadinimas VARCHAR(120) NOT NULL,
  vadovas_id  CHAR(36) NULL,               -- FK pridedamas žemiau (ciklas su Darbuotojas)
  aktyvus     TINYINT(1) NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1))
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Darbuotojas (
  id             CHAR(36) PRIMARY KEY,
  kodas          VARCHAR(16) NOT NULL UNIQUE,
  padalinys_id   CHAR(36) NULL,
  vardas_pavardė VARCHAR(120) NOT NULL,
  el_paštas      VARCHAR(120) NULL,
  aktyvus        TINYINT(1) NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1)),
  CONSTRAINT fk_darbuotojas_padalinys FOREIGN KEY (padalinys_id) REFERENCES Padalinys(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE Padalinys
  ADD CONSTRAINT fk_padalinys_vadovas FOREIGN KEY (vadovas_id) REFERENCES Darbuotojas(id);

CREATE TABLE Paskyra (
  id                  CHAR(36) PRIMARY KEY,
  darbuotojas_id      CHAR(36) NOT NULL UNIQUE,
  rolė_id             CHAR(36) NOT NULL,
  prisijungimas       VARCHAR(64) NOT NULL UNIQUE,
  slaptažodžio_maiša  VARCHAR(255) NOT NULL,
  aktyvi              TINYINT(1) NOT NULL DEFAULT 1 CHECK (aktyvi IN (0, 1)),
  neteisingi_bandymai INT NOT NULL DEFAULT 0,
  užrakinta_iki       VARCHAR(20) NULL,
  CONSTRAINT fk_paskyra_darbuotojas FOREIGN KEY (darbuotojas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_paskyra_rolė FOREIGN KEY (rolė_id) REFERENCES Rolė(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE AtsakomybėsPaskyrimas (
  id              CHAR(36) PRIMARY KEY,
  seq             BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  darbuotojas_id  CHAR(36) NOT NULL,
  apimtis         VARCHAR(20) NOT NULL CHECK (apimtis IN ('VISA_SRITIS', 'PADALINYS')),
  padalinys_id    CHAR(36) NULL,
  pradžia         VARCHAR(10) NOT NULL,
  pabaiga         VARCHAR(10) NULL,
  tvirtintojas_id CHAR(36) NOT NULL,
  CHECK (apimtis = 'VISA_SRITIS' OR padalinys_id IS NOT NULL),
  CONSTRAINT fk_atsak_darb FOREIGN KEY (darbuotojas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_atsak_pad FOREIGN KEY (padalinys_id) REFERENCES Padalinys(id),
  CONSTRAINT fk_atsak_tvirt FOREIGN KEY (tvirtintojas_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE AuditoĮrašas (
  id            CHAR(36) PRIMARY KEY,
  seq           BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  paskyra_id    CHAR(36) NULL,
  laikas        VARCHAR(20) NOT NULL,
  veiksmas      VARCHAR(64) NOT NULL,
  objekto_tipas VARCHAR(64) NOT NULL,
  objekto_id    VARCHAR(255) NULL,
  rezultatas    VARCHAR(32) NOT NULL,
  detalės       TEXT NULL,
  INDEX ix_audit_laikas (laikas),
  CONSTRAINT fk_audit_paskyra FOREIGN KEY (paskyra_id) REFERENCES Paskyra(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Kategorija (
  id          CHAR(36) PRIMARY KEY,
  kodas       VARCHAR(16) NOT NULL UNIQUE,
  pavadinimas VARCHAR(120) NOT NULL,
  aprašymas   VARCHAR(500) NULL,
  aktyvi      TINYINT(1) NOT NULL DEFAULT 1 CHECK (aktyvi IN (0, 1))
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Tiekėjas (
  id           CHAR(36) PRIMARY KEY,
  įmonės_kodas VARCHAR(9) NOT NULL UNIQUE,
  pavadinimas  VARCHAR(160) NOT NULL,
  kontaktai    VARCHAR(300) NULL,
  aktyvus      TINYINT(1) NOT NULL DEFAULT 1 CHECK (aktyvus IN (0, 1))
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE PriskyrimoUžklausa (
  id               CHAR(36) PRIMARY KEY,
  seq              BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  numeris          VARCHAR(32) NOT NULL UNIQUE,
  autorius_id      CHAR(36) NOT NULL,
  gavėjas_id       CHAR(36) NOT NULL,
  padalinys_id     CHAR(36) NOT NULL,
  kategorija_id    CHAR(36) NOT NULL,
  priežastis       VARCHAR(500) NOT NULL,
  prioritetas      VARCHAR(16) NOT NULL CHECK (prioritetas IN ('itprastas', 'aukstas', 'skubus')),
  būsena           VARCHAR(20) NOT NULL CHECK (būsena IN ('SUKURTA', 'PATEIKTA', 'PATVIRTINTA', 'ATMESTA', 'IVYKDYTA', 'ATSAUKTA')),
  sukurta          VARCHAR(20) NOT NULL,
  pateikta         VARCHAR(20) NULL,
  sprendėjas_id    CHAR(36) NULL,
  sprendimo_laikas VARCHAR(20) NULL,
  motyvas          VARCHAR(500) NULL,
  versija          INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_uzk_autorius FOREIGN KEY (autorius_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_uzk_gavejas FOREIGN KEY (gavėjas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_uzk_padalinys FOREIGN KEY (padalinys_id) REFERENCES Padalinys(id),
  CONSTRAINT fk_uzk_kategorija FOREIGN KEY (kategorija_id) REFERENCES Kategorija(id),
  CONSTRAINT fk_uzk_sprendejas FOREIGN KEY (sprendėjas_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE PirkimoUžsakymas (
  id              CHAR(36) PRIMARY KEY,
  seq             BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  numeris         VARCHAR(32) NOT NULL UNIQUE,
  užklausa_id     CHAR(36) NULL,
  iniciatorius_id CHAR(36) NOT NULL,
  tiekėjas_id     CHAR(36) NOT NULL,
  būsena          VARCHAR(20) NOT NULL CHECK (būsena IN ('RENGIAMAS', 'UZSAKYTAS', 'DALINAI_GAUTAS', 'GAUTAS', 'ATSAUKTAS')),
  sukurta         VARCHAR(20) NOT NULL,
  užsakyta        VARCHAR(20) NULL,
  CONSTRAINT fk_po_uzklausa FOREIGN KEY (užklausa_id) REFERENCES PriskyrimoUžklausa(id),
  CONSTRAINT fk_po_iniciatorius FOREIGN KEY (iniciatorius_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_po_tiekejas FOREIGN KEY (tiekėjas_id) REFERENCES Tiekėjas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE PirkimoPozicija (
  id            CHAR(36) PRIMARY KEY,
  seq           BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  užsakymas_id  CHAR(36) NOT NULL,
  kategorija_id CHAR(36) NOT NULL,
  aprašymas     VARCHAR(200) NOT NULL,
  kiekis        INT NOT NULL CHECK (kiekis > 0),
  gautas_kiekis INT NOT NULL DEFAULT 0,
  vieneto_kaina BIGINT NOT NULL CHECK (vieneto_kaina >= 0),
  CHECK (gautas_kiekis >= 0 AND gautas_kiekis <= kiekis),
  CONSTRAINT fk_poz_uzsakymas FOREIGN KEY (užsakymas_id) REFERENCES PirkimoUžsakymas(id),
  CONSTRAINT fk_poz_kategorija FOREIGN KEY (kategorija_id) REFERENCES Kategorija(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Sąskaita (
  id               CHAR(36) PRIMARY KEY,
  seq              BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  tiekėjas_id      CHAR(36) NOT NULL,
  užsakymas_id     CHAR(36) NULL,
  numeris          VARCHAR(64) NOT NULL,
  data             VARCHAR(10) NOT NULL,
  suma             BIGINT NOT NULL CHECK (suma >= 0),
  apmokėjimo_būsena VARCHAR(20) NOT NULL CHECK (apmokėjimo_būsena IN ('NEAPMOKETA', 'APMOKETA')),
  apmokėjimo_data  VARCHAR(10) NULL,
  UNIQUE KEY ux_saskaita_tiekejas_numeris (tiekėjas_id, numeris),
  CONSTRAINT fk_saskaita_tiekejas FOREIGN KEY (tiekėjas_id) REFERENCES Tiekėjas(id),
  CONSTRAINT fk_saskaita_po FOREIGN KEY (užsakymas_id) REFERENCES PirkimoUžsakymas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Dokumentas (
  id          CHAR(36) PRIMARY KEY,
  numeris     VARCHAR(32) NOT NULL UNIQUE,
  tipas       VARCHAR(32) NOT NULL CHECK (tipas IN ('PERDAVIMO_AKTAS', 'GRAZINIMO_DOKUMENTAS')),
  autorius_id CHAR(36) NOT NULL,
  sukurtas    VARCHAR(20) NOT NULL,
  CONSTRAINT fk_dok_autorius FOREIGN KEY (autorius_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE DokumentoVersija (
  dokumentas_id        CHAR(36) NOT NULL,
  versija              INT NOT NULL,
  failo_vieta          VARCHAR(255) NULL,
  turinio_maiša        VARCHAR(64) NOT NULL,
  šalių_duomenų_kopija JSON NOT NULL,
  sukurta              VARCHAR(20) NOT NULL,
  PRIMARY KEY (dokumentas_id, versija),
  CONSTRAINT fk_dokver_dok FOREIGN KEY (dokumentas_id) REFERENCES Dokumentas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE InventoriausVienetas (
  id             CHAR(36) PRIMARY KEY,
  turto_kodas    VARCHAR(16) NOT NULL UNIQUE,
  kategorija_id  CHAR(36) NOT NULL,
  sąskaita_id    CHAR(36) NULL,
  pozicija_id    CHAR(36) NULL,
  pavadinimas    VARCHAR(120) NOT NULL,
  serijinis_nr   VARCHAR(120) NULL UNIQUE,
  vieta          VARCHAR(120) NOT NULL,
  būklė          VARCHAR(32) NOT NULL DEFAULT 'TINKAMA',
  būsena         VARCHAR(20) NOT NULL CHECK (būsena IN ('LAISVAS', 'REZERVUOTAS', 'NAUDOJAMAS', 'SUGADINTAS')),
  gavimo_data    VARCHAR(10) NOT NULL,
  įsigijimo_data VARCHAR(10) NULL,
  vertė          BIGINT NULL,
  versija        INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_vienetas_kategorija FOREIGN KEY (kategorija_id) REFERENCES Kategorija(id),
  CONSTRAINT fk_vienetas_saskaita FOREIGN KEY (sąskaita_id) REFERENCES Sąskaita(id),
  CONSTRAINT fk_vienetas_pozicija FOREIGN KEY (pozicija_id) REFERENCES PirkimoPozicija(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE PerdavimoAktas (
  id                    CHAR(36) PRIMARY KEY,
  seq                   BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  numeris               VARCHAR(32) NOT NULL UNIQUE,
  užklausa_id           CHAR(36) NOT NULL,
  vienetas_id           CHAR(36) NOT NULL,
  perdavėjas_id         CHAR(36) NOT NULL,
  gavėjas_id            CHAR(36) NOT NULL,
  dokumentas_id         CHAR(36) NULL,
  versija               INT NULL,
  būsena                VARCHAR(24) NOT NULL CHECK (būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO', 'UZBAIGTAS', 'ANULIUOTAS')),
  sukurta               VARCHAR(20) NOT NULL,
  pateikta              VARCHAR(20) NULL,
  užbaigta              VARCHAR(20) NULL,
  anuliuota             VARCHAR(20) NULL,
  anuliavimo_priežastis VARCHAR(500) NULL,
  CONSTRAINT fk_aktas_uzklausa FOREIGN KEY (užklausa_id) REFERENCES PriskyrimoUžklausa(id),
  CONSTRAINT fk_aktas_vienetas FOREIGN KEY (vienetas_id) REFERENCES InventoriausVienetas(id),
  CONSTRAINT fk_aktas_perdavejas FOREIGN KEY (perdavėjas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_aktas_gavejas FOREIGN KEY (gavėjas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_aktas_versija FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Rezervacija (
  id               CHAR(36) PRIMARY KEY,
  aktas_id         CHAR(36) NOT NULL UNIQUE,
  vienetas_id      CHAR(36) NOT NULL,
  rezervuotojas_id CHAR(36) NOT NULL,
  pradžia          VARCHAR(20) NOT NULL,
  pabaiga          VARCHAR(20) NULL,
  būsena           VARCHAR(16) NOT NULL CHECK (būsena IN ('AKTYVI', 'ATLAISVINTA')),
  -- UQ* vienetas_id, kai būsena = AKTYVI (dalinis unikalumas)
  aktyvus_vienetas CHAR(36) GENERATED ALWAYS AS (IF(būsena = 'AKTYVI', vienetas_id, NULL)) STORED,
  UNIQUE KEY ux_rezervacija_aktyvi (aktyvus_vienetas),
  CONSTRAINT fk_rez_aktas FOREIGN KEY (aktas_id) REFERENCES PerdavimoAktas(id),
  CONSTRAINT fk_rez_vienetas FOREIGN KEY (vienetas_id) REFERENCES InventoriausVienetas(id),
  CONSTRAINT fk_rez_rezervuotojas FOREIGN KEY (rezervuotojas_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Priskyrimas (
  id             CHAR(36) PRIMARY KEY,
  vienetas_id    CHAR(36) NOT NULL,
  darbuotojas_id CHAR(36) NOT NULL,
  padalinys_id   CHAR(36) NULL,
  aktas_id       CHAR(36) NOT NULL UNIQUE,
  pradžia        VARCHAR(20) NOT NULL,
  pabaiga        VARCHAR(20) NULL,
  -- UQ* vienetas_id, kai pabaiga = NULL (dalinis unikalumas)
  atviras_vienetas CHAR(36) GENERATED ALWAYS AS (IF(pabaiga IS NULL, vienetas_id, NULL)) STORED,
  UNIQUE KEY ux_priskyrimas_atviras (atviras_vienetas),
  CONSTRAINT fk_pri_vienetas FOREIGN KEY (vienetas_id) REFERENCES InventoriausVienetas(id),
  CONSTRAINT fk_pri_darbuotojas FOREIGN KEY (darbuotojas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_pri_padalinys FOREIGN KEY (padalinys_id) REFERENCES Padalinys(id),
  CONSTRAINT fk_pri_aktas FOREIGN KEY (aktas_id) REFERENCES PerdavimoAktas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE GrąžinimoPrašymas (
  id                CHAR(36) PRIMARY KEY,
  seq               BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  numeris           VARCHAR(32) NOT NULL UNIQUE,   -- pridėta prie modelio: GR-numeriams
  priskyrimas_id    CHAR(36) NOT NULL,
  autorius_id       CHAR(36) NOT NULL,
  priežastis        VARCHAR(500) NOT NULL,
  pageidaujama_data VARCHAR(10) NULL,
  pateikta          VARCHAR(20) NOT NULL,
  būsena            VARCHAR(16) NOT NULL CHECK (būsena IN ('PATEIKTAS', 'PRIIMTAS')),
  versija           INT NOT NULL DEFAULT 1,
  -- UQ* priskyrimas_id, kai būsena = PATEIKTAS
  atviras_priskyrimas CHAR(36) GENERATED ALWAYS AS (IF(būsena = 'PATEIKTAS', priskyrimas_id, NULL)) STORED,
  UNIQUE KEY ux_grazinimas_atviras (atviras_priskyrimas),
  CONSTRAINT fk_grpr_priskyrimas FOREIGN KEY (priskyrimas_id) REFERENCES Priskyrimas(id),
  CONSTRAINT fk_grpr_autorius FOREIGN KEY (autorius_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE GrąžinimoDokumentas (
  id            CHAR(36) PRIMARY KEY,
  prašymas_id   CHAR(36) NOT NULL UNIQUE,
  priėmėjas_id  CHAR(36) NOT NULL,
  dokumentas_id CHAR(36) NULL,
  versija       INT NULL,
  būklė         VARCHAR(16) NOT NULL CHECK (būklė IN ('TINKAMA', 'SUGADINTA')),
  pastaba       VARCHAR(500) NULL,
  priimta       VARCHAR(20) NOT NULL,
  CONSTRAINT fk_grdok_prasymas FOREIGN KEY (prašymas_id) REFERENCES GrąžinimoPrašymas(id),
  CONSTRAINT fk_grdok_priemejas FOREIGN KEY (priėmėjas_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_grdok_versija FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE DokumentoPatvirtinimas (
  id             CHAR(36) PRIMARY KEY,
  seq            BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  dokumentas_id  CHAR(36) NOT NULL,
  versija        INT NOT NULL,
  šalis_id       CHAR(36) NOT NULL,
  šalies_vaidmuo VARCHAR(16) NOT NULL CHECK (šalies_vaidmuo IN ('PERDAVĖJAS', 'GAVĖJAS')),
  būdas          VARCHAR(16) NOT NULL CHECK (būdas IN ('SISTEMA')),
  patvirtinta    VARCHAR(20) NOT NULL,
  UNIQUE KEY ux_patvirtinimas (dokumentas_id, versija, šalies_vaidmuo),
  CONSTRAINT fk_patv_versija FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija),
  CONSTRAINT fk_patv_salis FOREIGN KEY (šalis_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE JudėjimoĮrašas (
  id               CHAR(36) PRIMARY KEY,
  seq              BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  operacijos_id    CHAR(36) NOT NULL UNIQUE,
  vienetas_id      CHAR(36) NOT NULL,
  autorius_id      CHAR(36) NOT NULL,
  dokumentas_id    CHAR(36) NULL,
  versija          INT NULL,
  tipas            VARCHAR(16) NOT NULL CHECK (tipas IN ('REGISTRAVIMAS', 'PERDAVIMAS', 'GRAZINIMAS')),
  laikas           VARCHAR(20) NOT NULL,
  iš_darbuotojo_id CHAR(36) NULL,
  į_darbuotojo_id  CHAR(36) NULL,
  pastaba          VARCHAR(500) NULL,
  INDEX ix_judejimas_vienetas (vienetas_id, laikas),
  INDEX ix_judejimas_laikas (laikas),
  CONSTRAINT fk_jud_vienetas FOREIGN KEY (vienetas_id) REFERENCES InventoriausVienetas(id),
  CONSTRAINT fk_jud_autorius FOREIGN KEY (autorius_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_jud_versija FOREIGN KEY (dokumentas_id, versija) REFERENCES DokumentoVersija(dokumentas_id, versija),
  CONSTRAINT fk_jud_is FOREIGN KEY (iš_darbuotojo_id) REFERENCES Darbuotojas(id),
  CONSTRAINT fk_jud_i FOREIGN KEY (į_darbuotojo_id) REFERENCES Darbuotojas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Pranešimas (
  id               CHAR(36) PRIMARY KEY,
  seq              BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  raktas           VARCHAR(255) NOT NULL UNIQUE,   -- idempotencijos raktas
  operacijos_id    CHAR(36) NULL,
  objekto_tipas    VARCHAR(64) NULL,
  objekto_id       VARCHAR(255) NULL,
  gavėjo_el_paštas VARCHAR(120) NOT NULL,
  tema             VARCHAR(255) NOT NULL,
  tekstas          TEXT NOT NULL,
  būsena           VARCHAR(16) NOT NULL CHECK (būsena IN ('LAUKIA', 'ISSIUSTA', 'KLAIDA')),
  bandymų_skaičius INT NOT NULL DEFAULT 0,
  sukurtas         VARCHAR(20) NOT NULL,
  kitas_bandymas   VARCHAR(20) NULL,
  CONSTRAINT fk_pran_operacija FOREIGN KEY (operacijos_id) REFERENCES JudėjimoĮrašas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE SiuntimoBandymas (
  pranešimas_id   CHAR(36) NOT NULL,
  bandymo_nr      INT NOT NULL,
  laikas          VARCHAR(20) NOT NULL,
  rezultatas      VARCHAR(8) NOT NULL CHECK (rezultatas IN ('OK', 'KLAIDA')),
  klaidos_tekstas TEXT NULL,
  PRIMARY KEY (pranešimas_id, bandymo_nr),
  CONSTRAINT fk_siunt_pran FOREIGN KEY (pranešimas_id) REFERENCES Pranešimas(id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
