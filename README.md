# IVIS – įmonės IT inventoriaus valdymo sistema (prototipas)

Veikiantis, lokaliai paleidžiamas prototipas pagal specifikacijas D1 (poreikiai), D2 (reikalavimai) ir D3 (projektavimas).

## Java backend su MySQL (pagrindinis variantas)

Backend'as – `backend/` (Spring Boot 3.4, Java 21, Flyway, JdbcTemplate). Frontend'as – `public/` (tas pats, kurį tiekia Node prototipas). Schema – `backend/src/main/resources/db/migration/V1__schema.sql`, ją taiko Flyway paleidimo metu.

Reikia: JDK 21+, Maven 3.9+ ir MySQL 8.x serverio.

1. Sukurkite duomenų bazę ir vartotoją (vietinei plėtrai):

   ```sql
   CREATE DATABASE ivis CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'ivis'@'127.0.0.1' IDENTIFIED BY 'ivis-dev';
   GRANT ALL PRIVILEGES ON ivis.* TO 'ivis'@'127.0.0.1';
   ```

2. Paleiskite backend'ą (iš `backend/`):

   ```bash
   mvn spring-boot:run
   ```

   Numatytasis adresas: `jdbc:mysql://127.0.0.1:3308/ivis`. Keičiama aplinkos kintamaisiais `IVIS_DB_URL`, `IVIS_DB_USER`, `IVIS_DB_PASSWORD`, `IVIS_PORT`, `IVIS_PUBLIC_DIR`.

3. Atidarykite **http://127.0.0.1:8000**. Pirmo paleidimo metu Flyway sukuria schemą, o demo duomenis įkelia `Seeder` (tik tuščią duomenų bazę). Demo paskyros – žr. žemiau, slaptažodis `demo1234`.

Pastabos:
- Vietinei plėtrai URL turi `allowPublicKeyRetrieval=true&useSSL=false`, nes MySQL 8 `caching_sha2_password` be TLS kitaip neprisijungia. Gamyboje naudokite TLS.
- Visos rašymo operacijos vykdomos vienoje transakcijoje; vienas globalus užraktas (`RequestLock`) serializuoja užklausas ir pašto siuntimo darbininką, kaip Node prototipe.
- Demo `smoke` patikra (HTTP lygiu, reikia Node 22+ ir veikiančio serverio): `node backend/scripts/smoke-flow.mjs`.

### Java testai

Testai (`backend/src/test/java`) paleidžia tikrą MySQL, bet ne `ivis`, o atskirą `ivis_test` duomenų bazę. Prieš kiekvieną testą schema išvaloma ir įkeliami demo duomenys. Valymas veikia tik tada, kai duomenų bazės URL turi `_test`.

1. Sukurkite testų duomenų bazę (root vartotoju):

   ```sql
   CREATE DATABASE ivis_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   GRANT ALL PRIVILEGES ON ivis_test.* TO 'ivis'@'127.0.0.1';
   ```

2. Paleiskite testus (iš `backend/`):

   ```bash
   mvn test
   ```

   Jei MySQL veikia ne `127.0.0.1:3306`, nustatykite `IVIS_TEST_DB_URL` (ir `IVIS_TEST_DB_USER`, `IVIS_TEST_DB_PASSWORD`).

Testai: `AuthAndRolesTest`, `PerdavimoCycleTest`, `ValidationTest`, `LockoutTest`, `MailFailureTest` (atitinka Node `test/smoke.test.js` scenarijus). Pašto išvestis rašoma į `backend/target/test-outbox.jsonl`.
- Node prototipas (`server.js`, SQLite) lieka kaip nuorodos realizacija; žr. žemiau.

## Node prototipas (SQLite, be išorinių priklausomybių)

Reikia **Node.js 22.13+** (duomenų bazei naudojamas įmontuotas modulis `node:sqlite`; išorinių paketų diegti nereikia). Sistema patikrinta su Node.js 26.15; 22.x versijos nebandytos.

```bash
cd ivis
node server.js
```

Atidarykite naršyklėje: **http://127.0.0.1:8000**

Pirmo paleidimo metu sukuriama SQLite duomenų bazė `data/ivis.db` su demo duomenimis. Schema – `db/schema.sql` (pagal `docs/Duomenu-bazes-modelis-v2.drawio`). Norint pradėti iš naujo, ištrinkite `data/ivis.db` (ir šalia esančius `ivis.db-wal`, `ivis.db-shm`).

Testai:

```bash
node --test test/smoke.test.js
```

## Demo paskyros

Visoms paskyroms slaptažodis: **`demo1234`**

| Prisijungimo vardas | Rolė | Padalinys |
|---|---|---|
| `darbuotojas1` | Darbuotojas | IT |
| `darbuotojas2` | Darbuotojas | IT |
| `vadovas` | Padalinio vadovas | IT |
| `atsakingas` | Atsakingas asmuo (paskirtas visai sričiai) | Administracija |
| `finansai` | Finansų skyriaus specialistas | Finansų skyrius |
| `direktorius` | Generalinis direktorius | Administracija |
| `admin` | Administratorius (be prieigos prie verslo duomenų) | – |

Demo duomenyse yra 4 kategorijos, 2 tiekėjai, 5 inventoriaus vienetai (vienas priskirtas `darbuotojas1`).

## Kas realizuota

**Vartotojo scenarijai (D2 U1–U8):**

- **U1** – padalinio vadovas sukuria ir pateikia priskyrimo užklausą (`#/uzklausos`).
- **U2** – inventoriaus peržiūra su paieška, kategorijos ir būsenos filtrais, rūšiavimu ir CSV eksportu (`#/inventorius`).
- **U3** – atsakingas asmuo patvirtinus užklausą rengia perdavimo aktą: laisvas vienetas rezervuojamas, o akto laukai ir būsena keičiami vienoje operacijoje.
- **U4** – akto patvirtinimas abiejų šalių (perduodantis ir gaunantis). Inventorius priskiriamas tik tada, kai patvirtino abi šalys. Pakartotinis patvirtinimas nesukuria antro įrašo.
- **U5** – darbuotojas pateikia grąžinimo prašymą, atsakingas asmuo priima ir nurodo būklę (tinkama → laisvas, sugadinta → sugadintas).
- **U6** – finansų skyriui siunčiami pranešimai apie naudotojo pasikeitimą ir grąžinimą.
- **U7** – pirkimo užsakymas su pozicijomis, užsakymo pažymėjimas, gavimas dalimis (vienetai sukuriami automatiškai; galima įvesti serijinius numerius).
- **U8** – užklausos įvertinimas: patvirtinti arba atmesti su motyvu.

**Kiti reikalavimai:**

- Rolėmis pagrįstos teisės (serverio pusėje, NS01): kiekvienas API maršrutas tikrina rolę; darbuotojas mato tik savo inventorių, vadovas – savo padalinį.
- Atsakingo asmens paskyrimas su galiojimo laikotarpiu ir persidengimo kontrole (`#/atsakomybes`, DIR).
- Judėjimo įrašai, auditas (PF04) su nesėkmingų veiksmų fiksavimu.
- Ataskaitos (FR18–FR20): priskirtas turtas pasirinktai dienai ir judėjimai intervale su CSV eksportu (UTF-8 su BOM, kabliataškis).
- Slaptažodžiai hash'uojami PBKDF2-SHA256 (200 000 iteracijų, druska) – NS03.
- Sesija baigiasi po 15 min. neveiklumo; po 10 nesėkmingų prijungimų paskyra užrakinama 15 min. – NS06.
- Laikas saugomas UTC, rodomas Europe/Vilnius; pinigai saugomi centais, tiksliai – NV03/NV04.
- Pranešimų eilė su bandymais: po 5 nesėkmingų bandymų įrašas pažymimas KLAIDA ir administratorius gali jį pakartoti (FR34).
- Lietuviška sąsaja (NK01), UTF-8, datos formatu `YYYY-MM-DD`.

**Testai** (`test/smoke.test.js`) – 5 scenarijai: prisijungimas ir teisės; pilnas perdavimo/grąžinimo ciklas su rezervavimo konflikto ir idempotencijos patikrinimais; įvesties validacija; prisijungimo blokavimas; el. pašto klaidų ribos.

## Nukrypimai nuo specifikacijų (supaprastinimai)

Prototipas siekia veikiančios logikos, todėl kai kur tyčia supaprastinta:

- **Saugykla:** SQLite (`node:sqlite`) su 24 lentelėmis pagal D3 modelį. Transakcijos (ND02) – tikros (`BEGIN`/`COMMIT`/`ROLLBACK`). Prototipui tai viena failo DB; produkcijai – MySQL/PostgreSQL.
- **Modelio nukrypimai:**
  - Pirminiai raktai – UUID (kaip modelyje). Vartotojui rodomi žmogui skirti numeriai (`UZK-0001`, `AKT-0001`, `GR-0001`, `INV-00001`).
  - `GrąžinimoPrašymas` turi papildomą `numeris` (UQ) grąžinimo numeriui rodyti – modelyje jo nėra.
  - Pinigų sumos saugomos centais (sveikasis skaičius), o ne `decimal(12,2)` – tiksli aritmetika (NV03).
  - Sesijos laikomos serverio atmintyje: serveriui perkrovus reikia prisijungti iš naujo. Duomenys išlieka DB.
- **El. paštas:** laiškai rašomi į `data/el-pasto-outbox.jsonl`, SMTP nenaudojamas. Gedimui imituoti: `IVIS_MAIL_FAIL=1`.
- **Dokumentai:** perdavimo aktas atidaromas kaip spausdinamas HTML puslapis (`/api/acts/:id/print`, spausdinti per Ctrl+P → PDF). Akto versija (DokumentoVersija) su šalių duomenų kopija ir turinio maiša įrašoma, kai aktas pateikiamas šalims; failo nesaugoma – HTML generuojamas iš duomenų.
- **Tinklas:** tik HTTP `127.0.0.1`; nėra Nginx, TLS, slapukai nėra pažymėti `Secure`.
- **Būsenos:** grąžinimo būsena „GRAZINTAS“ neįrašoma kaip atskira inventoriaus būsena – ji atsispindi judėjimo įraše, o vienetas iškart lieka LAISVAS arba SUGADINTAS.
- **Vadovo matomumas:** vadovas mato tik tuos vienetus, kuriuos naudoja jo padalinio darbuotojas; laisvų vienetų (be naudotojo) jis nemato.
- **Vartotojų redagavimas:** administratorius gali sukurti vartotoją, blokuoti/aktyvuoti, atrakinti ir atstatyti slaptažodį; pilno profilio redagavimo forma nėra.
- **Užklausos atšaukimas:** patvirtintą užklausą galima atšaukti tik tol, kol jai nėra sukurtas perdavimo aktas.
- **Sąsaja:** ekranai įgyvendinti supaprastintai, ne pilnai pagal D3 wireframe'us; mobilusis pritaikymas minimalus.

## Struktūra

```
ivis/
├── server.js            # HTTP sluoksnis: užklausos, statiniai failai, sesijos slapukas, fono siuntėjas
├── src/
│   ├── config.js        # nustatymai, rolės, būsenų sąrašai
│   ├── db.js            # SQLite prieiga, transakcijos, numeravimas, auditas
│   ├── util.js          # laikas (Europe/Vilnius), pinigai, slaptažodžiai, įvesties tikrinimas
│   ├── domain.js        # sesijos, teisės, SQL rodiniai, rezervavimas/perdavimas/grąžinimas
│   ├── routes.js        # API maršrutai (forma sutampa su public/app.js)
│   ├── mail.js          # pranešimų eilė ir bandymai (FR34)
│   └── seed.js          # demo duomenys (tik tuščiai DB)
├── db/
│   └── schema.sql       # SQLite schema pagal D3 duomenų bazės modelį
├── docs/                # duomenų bazės modelis (.drawio) ir jo peržiūra
├── public/
│   ├── index.html       # vienas SPA puslapis
│   ├── app.js           # sąsaja (hash maršrutai, lietuviškas tekstas)
│   └── style.css
├── test/
│   └── smoke.test.js    # integraciniai testai (node:test)
├── data/                # sukuriama paleidus (DB ir el. pašto išvestis)
├── package.json
└── README.md
```

Aplinkos kintamieji: `IVIS_PORT` (numatyta 8000), `IVIS_HOST` (127.0.0.1), `IVIS_DB` (DB failo kelias, numatyta `data/ivis.db`), `IVIS_NO_WORKER=1` (išjungti fone veikiantį pranešimų siuntėją), `IVIS_MAIL_FAIL=1` (imituoti el. pašto klaidas).
