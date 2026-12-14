package lt.ivis.service;

import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.support.Db;
import lt.ivis.support.Passwords;
import lt.ivis.support.Row;
import lt.ivis.support.Util;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Demo duomenys (port of Node src/seed.js). Įkeliami tik tuščią duomenų bazę, pirmą kartą paleidus. */
@Component
public class Seeder implements ApplicationRunner {
    private final Db db;
    private final Domain domain;
    private final AuditService audit;
    private final Passwords passwords;
    private final TransactionTemplate tx;

    public Seeder(Db db, Domain domain, AuditService audit, Passwords passwords, TransactionTemplate tx) {
        this.db = db;
        this.domain = domain;
        this.audit = audit;
        this.passwords = passwords;
        this.tx = tx;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (db.count("SELECT COUNT(*) FROM Darbuotojas") > 0) return;
        tx.executeWithoutResult(s -> seed());
    }

    private void seed() {
        String ts = Util.nowIso();
        Map<String, String> roles = new LinkedHashMap<>();
        String[][] roleRows = {
                {Domain.EMP, "Darbuotojas"}, {Domain.HEAD, "Padalinio vadovas"}, {Domain.RESP, "Atsakingas asmuo"},
                {Domain.FIN, "Finansų skyrius"}, {Domain.DIR, "Generalinis direktorius"}, {Domain.ADM, "Administratorius"}};
        for (String[] r : roleRows) {
            String id = Util.uuid();
            roles.put(r[0], id);
            db.exec("INSERT INTO Rolė (id, kodas, pavadinimas) VALUES (?, ?, ?)", id, r[0], r[1]);
        }

        String it = dep("IT", "Informacinių technologijų skyrius");
        String adm = dep("ADM", "Administracija");
        String fin = dep("FIN", "Finansų skyrius");

        String pw = passwords.hash("demo1234");   // tik prototipui – demo paskyros
        String admin = usr("admin", "Sistemos administratorius", roles.get(Domain.ADM), adm, pw);
        String dir = usr("direktorius", "Generalinis direktorius", roles.get(Domain.DIR), adm, pw);
        String head = usr("vadovas", "Padalinio vadovas", roles.get(Domain.HEAD), it, pw);
        String resp = usr("atsakingas", "Atsakingas asmuo", roles.get(Domain.RESP), adm, pw);
        usr("finansai", "Finansų skyriaus specialistas", roles.get(Domain.FIN), fin, pw);
        String emp1 = usr("darbuotojas1", "Darbuotojas Vienas", roles.get(Domain.EMP), it, pw);
        usr("darbuotojas2", "Darbuotojas Du", roles.get(Domain.EMP), it, pw);

        db.exec("UPDATE Padalinys SET vadovas_id = ? WHERE id = ?", head, it);
        db.exec("INSERT INTO AtsakomybėsPaskyrimas (id, darbuotojas_id, apimtis, padalinys_id, pradžia, pabaiga, tvirtintojas_id) "
                + "VALUES (?, ?, 'VISA_SRITIS', NULL, '2020-01-01', NULL, ?)", Util.uuid(), resp, dir);

        Map<String, String> cat = new LinkedHashMap<>();
        String[][] catRows = {
                {"KOMP", "Kompiuteriai", "Nešiojamieji ir stacionarūs kompiuteriai"},
                {"MON", "Monitoriai", "Ekranai"},
                {"PER", "Periferija", "Klaviatūros, pelės, ausinės"},
                {"TEL", "Mobilieji įrenginiai", "Telefonai ir planšetės"}};
        for (String[] c : catRows) {
            String id = Util.uuid();
            cat.put(c[0], id);
            db.exec("INSERT INTO Kategorija (id, kodas, pavadinimas, aprašymas, aktyvi) VALUES (?, ?, ?, ?, 1)", id, c[0], c[1], c[2]);
        }
        db.exec("INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)",
                Util.uuid(), "100000001", "Demo tiekėjas UAB", "demo@tiekejas.example");
        db.exec("INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)",
                Util.uuid(), "100000002", "Pavyzdinis prekeivis UAB", "pardavimai@prekeivis.example");

        // Pavyzdiniai vienetai: 2 laisvi nešiojamieji, 2 laisvi monitoriai, 1 naudojamas (darbuotojas1)
        User actor = domain.userById(resp);
        domain.createUnits(actor, cat.get("KOMP"), "Nešiojamasis kompiuteris", "IT skyrius / 204 kab.", 2, null, null, null);
        domain.createUnits(actor, cat.get("MON"), "Monitorius 24 col.", "IT skyrius / sandėlis", 2, null, null, null);
        List<String> assigned = domain.createUnits(actor, cat.get("KOMP"), "Nešiojamasis kompiuteris", "IT skyrius / 204 kab.",
                1, List.of("SN-DEMO-0001"), null, null);
        // Perdavimas turi būti po registravimo (kitaip ataskaita rodytų registravimą kaip paskutinį judėjimą).
        seedAssignment(assigned.get(0), head, resp, emp1, it, cat.get("KOMP"), Util.nowIso());

        audit.write("PRADINIAI_DUOMENYS", null, null, null, null, "demo duomenys įkelti", "sistema");
    }

    private String dep(String code, String name) {
        String id = Util.uuid();
        db.exec("INSERT INTO Padalinys (id, kodas, pavadinimas, vadovas_id, aktyvus) VALUES (?, ?, ?, NULL, 1)", id, code, name);
        return id;
    }

    private String usr(String username, String fullName, String roleId, String depId, String pw) {
        String id = Util.uuid();
        db.exec("INSERT INTO Darbuotojas (id, kodas, padalinys_id, vardas_pavardė, el_paštas, aktyvus) VALUES (?, ?, ?, ?, ?, 1)",
                id, db.nextNumber("Darbuotojas", "kodas", "DRB-", 4), depId, fullName, username + "@example.lt");
        db.exec("INSERT INTO Paskyra (id, darbuotojas_id, rolė_id, prisijungimas, slaptažodžio_maiša, aktyvi, neteisingi_bandymai, užrakinta_iki) "
                + "VALUES (?, ?, ?, ?, ?, 1, 0, NULL)", Util.uuid(), id, roleId, username, pw);
        return id;
    }

    /** Užbaigtas perdavimas: užklausa → aktas → dokumentas → patvirtinimai → priskyrimas. */
    private void seedAssignment(String itemId, String head, String resp, String emp, String dept, String catId, String ts) {
        String rqId = Util.uuid();
        String rqNumber = db.nextNumber("PriskyrimoUžklausa", "numeris", "UZK-", 4);
        db.exec("INSERT INTO PriskyrimoUžklausa (id, numeris, autorius_id, gavėjas_id, padalinys_id, kategorija_id, priežastis, "
                + "prioritetas, būsena, sukurta, pateikta, sprendėjas_id, sprendimo_laikas, motyvas, versija) "
                + "VALUES (?, ?, ?, ?, ?, ?, 'Demo: pirmasis priskyrimas', 'itprastas', 'IVYKDYTA', ?, ?, ?, ?, NULL, 1)",
                rqId, rqNumber, head, emp, dept, catId, ts, ts, resp, ts);

        String actNumber = db.nextNumber("PerdavimoAktas", "numeris", "AKT-", 4);
        String docId = Util.uuid();
        db.exec("INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, 'PERDAVIMO_AKTAS', ?, ?)",
                docId, actNumber, resp, ts);
        Map<String, Object> it = db.one("SELECT turto_kodas, pavadinimas, serijinis_nr FROM InventoriausVienetas WHERE id = ?", itemId);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("aktas", actNumber);
        data.put("užklausa", rqNumber);
        data.put("turto_kodas", Row.s(it, "turto_kodas"));
        data.put("pavadinimas", Row.s(it, "pavadinimas"));
        data.put("serijinis_nr", Row.s(it, "serijinis_nr"));
        domain.snapshotVersion(docId, data, ts);

        String actId = Util.uuid();
        db.exec("INSERT INTO PerdavimoAktas (id, numeris, užklausa_id, vienetas_id, perdavėjas_id, gavėjas_id, dokumentas_id, versija, "
                + "būsena, sukurta, pateikta, užbaigta, anuliuota, anuliavimo_priežastis) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'UZBAIGTAS', ?, ?, ?, NULL, NULL)",
                actId, actNumber, rqId, itemId, resp, emp, docId, ts, ts, ts);
        db.exec("INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta) "
                + "VALUES (?, ?, 1, ?, 'PERDAVĖJAS', 'SISTEMA', ?)", Util.uuid(), docId, resp, ts);
        db.exec("INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta) "
                + "VALUES (?, ?, 1, ?, 'GAVĖJAS', 'SISTEMA', ?)", Util.uuid(), docId, emp, ts);
        db.exec("INSERT INTO Rezervacija (id, aktas_id, vienetas_id, rezervuotojas_id, pradžia, pabaiga, būsena) "
                + "VALUES (?, ?, ?, ?, ?, ?, 'ATLAISVINTA')", Util.uuid(), actId, itemId, resp, ts, ts);
        db.exec("INSERT INTO Priskyrimas (id, vienetas_id, darbuotojas_id, padalinys_id, aktas_id, pradžia, pabaiga) "
                + "VALUES (?, ?, ?, ?, ?, ?, NULL)", Util.uuid(), itemId, emp, dept, actId, ts);
        db.exec("UPDATE InventoriausVienetas SET būsena = 'NAUDOJAMAS', versija = versija + 1 WHERE id = ?", itemId);
        domain.insertMovement("PERDAVIMAS", itemId, resp, ts, resp, emp, docId, 1, "Demo duomenys");
    }
}
