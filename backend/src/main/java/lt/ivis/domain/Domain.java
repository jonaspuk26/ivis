package lt.ivis.domain;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import com.fasterxml.jackson.databind.ObjectMapper;
import lt.ivis.config.IvisProperties;
import lt.ivis.service.AuditService;
import lt.ivis.service.MailService;
import lt.ivis.support.Db;
import lt.ivis.support.Row;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Domeno taisyklės ir SQL rodiniai. Atitinka Node src/domain.js. Visos keitimo operacijos
 * vykdomos kviečiančio kontrolerio @Transactional metode (klaida → ROLLBACK).
 */
@Service
public class Domain {
    public static final String EMP = "darbuotojas";
    public static final String HEAD = "padalinio_vadovas";
    public static final String RESP = "atsakingas_asmuo";
    public static final String FIN = "finansu_skyrius";
    public static final String DIR = "generalinis_direktorius";
    public static final String ADM = "administratorius";

    public static final List<String> ITEM_STATUS = List.of("LAISVAS", "REZERVUOTAS", "NAUDOJAMAS", "SUGADINTAS");
    public static final List<String> REQ_STATUS = List.of("SUKURTA", "PATEIKTA", "PATVIRTINTA", "ATMESTA", "IVYKDYTA", "ATSAUKTA");
    public static final List<String> PRIORITIES = List.of("itprastas", "aukstas", "skubus");
    public static final List<String> ACT_OPEN = List.of("RENGIAMAS", "LAUKIA_PATVIRTINIMO");
    public static final List<String> ALL_ROLES = List.of(EMP, HEAD, RESP, FIN, DIR, ADM);
    /** Visos rolės, kurios mato inventorių, aktus, grąžinimus. */
    public static final String[] BUSINESS_ROLES = {EMP, HEAD, RESP, FIN, DIR};

    public static final String COOKIE = "ivis_sid";
    public static final String REQ_USER = "ivis.user";
    public static final String REQ_TOKEN = "ivis.token";

    private final Db db;
    private final AuditService audit;
    private final MailService mail;
    private final Sessions sessions;
    private final IvisProperties props;
    private final ObjectMapper json;

    public Domain(Db db, AuditService audit, MailService mail, Sessions sessions, IvisProperties props, ObjectMapper json) {
        this.db = db;
        this.audit = audit;
        this.mail = mail;
        this.sessions = sessions;
        this.props = props;
        this.json = json;
    }

    public Db db() {
        return db;
    }

    public AuditService audit() {
        return audit;
    }

    public MailService mail() {
        return mail;
    }

    public Sessions sessions() {
        return sessions;
    }

    public IvisProperties props() {
        return props;
    }

    // ---------------------------------------------------------------- vartotojai
    public static final String USER_SQL = "SELECT d.id AS id, d.kodas AS code, d.vardas_pavardė AS full_name, d.el_paštas AS email, "
            + "d.padalinys_id AS department_id, dep.pavadinimas AS department_name, d.aktyvus AS emp_active, "
            + "p.id AS paskyra_id, p.prisijungimas AS username, p.aktyvi AS acc_active, p.slaptažodžio_maiša AS password_hash, "
            + "p.neteisingi_bandymai AS failed_logins, p.užrakinta_iki AS locked_until, r.kodas AS role "
            + "FROM Darbuotojas d "
            + "LEFT JOIN Paskyra p ON p.darbuotojas_id = d.id "
            + "LEFT JOIN Rolė r ON r.id = p.rolė_id "
            + "LEFT JOIN Padalinys dep ON dep.id = d.padalinys_id";

    static User toUser(Map<String, Object> r) {
        if (r == null) return null;
        return new User(Row.s(r, "id"), Row.s(r, "code"), Row.s(r, "full_name"), Row.s(r, "email"),
                Row.s(r, "username"), Row.s(r, "paskyra_id"), Row.s(r, "role"), Row.s(r, "department_id"),
                Row.s(r, "department_name"), Row.b(r, "emp_active") && Row.b(r, "acc_active"),
                Row.s(r, "password_hash"), Row.l(r, "failed_logins"), Row.s(r, "locked_until"));
    }

    public User userById(String id) {
        return toUser(db.one(USER_SQL + " WHERE d.id = ?", id));
    }

    public User userByUsername(String name) {
        return toUser(db.one(USER_SQL + " WHERE p.prisijungimas = ?", name));
    }

    public List<User> allUsers() {
        return db.all(USER_SQL).stream().map(Domain::toUser).toList();
    }

    public List<User> activeUsers() {
        return db.all(USER_SQL + " WHERE d.aktyvus = 1 AND p.aktyvi = 1").stream().map(Domain::toUser).toList();
    }

    public List<User> activeUsersWithRole(String role) {
        return db.all(USER_SQL + " WHERE d.aktyvus = 1 AND p.aktyvi = 1 AND r.kodas = ?", role).stream().map(Domain::toUser).toList();
    }

    public String nameOf(String id) {
        if (id == null) return null;
        Map<String, Object> r = db.one("SELECT vardas_pavardė AS n FROM Darbuotojas WHERE id = ?", id);
        return r == null ? null : Row.s(r, "n");
    }

    public static String addr(User u) {
        return u.email() != null && !u.email().isEmpty() ? u.email() : u.username();
    }

    public String roleId(String kodas) {
        return Row.s(db.one("SELECT id FROM Rolė WHERE kodas = ?", kodas), "id");
    }

    public String departmentOrNull(Object v) {
        if (v == null || "".equals(v)) return null;
        String id = Util.idOf(v, "Padalinys");
        if (db.one("SELECT 1 AS x FROM Padalinys WHERE id = ?", id) == null) throw ApiException.fail(422, "Padalinys nerastas.");
        return id;
    }

    /** Sesijos vartotojas. Tikrinama, ar paskyra dar aktyvi. Įrašoma į užklausos atributus (auditui). */
    public User currentUser(HttpServletRequest req) {
        String token = tokenOf(req);
        String uid = sessions.lookup(token);
        User u = userById(uid);
        if (u == null || !u.active()) {
            sessions.close(token);
            throw ApiException.fail(401, "Paskyra užblokuota arba nebegalioja.");
        }
        req.setAttribute(REQ_USER, u);
        req.setAttribute(REQ_TOKEN, token);
        return u;
    }

    public static String tokenOf(HttpServletRequest req) {
        Cookie[] cookies = req.getCookies();
        if (cookies == null) return null;
        for (Cookie c : cookies) if (COOKIE.equals(c.getName())) return c.getValue();
        return null;
    }

    public void needRole(User user, String... roles) {
        if (!Arrays.asList(roles).contains(user.role())) throw ApiException.fail(403, "Neturite teisės atlikti šio veiksmo.");
    }

    public boolean isResponsible(String uid) {
        String today = Util.vilniusToday();
        return db.count("SELECT COUNT(*) FROM AtsakomybėsPaskyrimas WHERE darbuotojas_id = ? AND pradžia <= ? "
                + "AND (pabaiga IS NULL OR pabaiga >= ?)", uid, today, today) > 0;
    }

    public void needResponsible(User user) {
        needRole(user, RESP);
        if (!isResponsible(user.id())) {
            throw ApiException.fail(403, "Atsakingo asmens paskyrimas nenustatytas arba nebegalioja. Kreipkitės į generalinį direktorių.");
        }
    }

    // ---------------------------------------------------------------- matomumas
    public static boolean itemVisible(User u, Map<String, Object> v) {
        switch (u.role()) {
            case EMP: return u.id().equals(Row.s(v, "holder_id"));
            case HEAD: return Row.s(v, "holder_id") != null && u.departmentId() != null && u.departmentId().equals(Row.s(v, "department_id"));
            case RESP: case FIN: case DIR: return true;
            default: return false;
        }
    }

    public static boolean requestVisible(User u, Map<String, Object> v) {
        switch (u.role()) {
            case HEAD: return u.departmentId() != null && u.departmentId().equals(Row.s(v, "department_id"));
            case RESP: case FIN: case DIR: return true;
            default: return false;
        }
    }

    public static boolean actVisible(User u, Map<String, Object> v) {
        switch (u.role()) {
            case EMP: return u.id().equals(Row.s(v, "recipient_id"));
            case HEAD: return u.departmentId() != null && u.departmentId().equals(Row.s(v, "department_id"));
            case RESP: case FIN: case DIR: return true;
            default: return false;
        }
    }

    public static boolean returnVisible(User u, Map<String, Object> v) {
        switch (u.role()) {
            case EMP: return u.id().equals(Row.s(v, "requester_id"));
            case HEAD: return u.departmentId() != null && u.departmentId().equals(Row.s(v, "requester_dept"));
            case RESP: case FIN: case DIR: return true;
            default: return false;
        }
    }

    // ---------------------------------------------------------------- SQL rodiniai
    public static final String ITEM_SQL = "SELECT i.id AS id, i.turto_kodas AS asset_code, i.pavadinimas AS name, i.serijinis_nr AS serial_no, "
            + "i.vieta AS location, i.būsena AS status, i.kategorija_id AS category_id, k.pavadinimas AS category, "
            + "pr.darbuotojas_id AS holder_id, hd.vardas_pavardė AS holder_name, "
            + "hd.padalinys_id AS department_id, hdp.pavadinimas AS department_name, "
            + "i.įsigijimo_data AS acquired_on, i.vertė AS value_cents, i.sąskaita_id AS invoice_id, "
            + "rz.aktas_id AS reserved_act_id, i.gavimo_data AS created_at, i.pozicija_id AS purchase_line_id, "
            + "i.būklė AS `condition` "
            + "FROM InventoriausVienetas i "
            + "JOIN Kategorija k ON k.id = i.kategorija_id "
            + "LEFT JOIN Priskyrimas pr ON pr.vienetas_id = i.id AND pr.pabaiga IS NULL "
            + "LEFT JOIN Darbuotojas hd ON hd.id = pr.darbuotojas_id "
            + "LEFT JOIN Padalinys hdp ON hdp.id = hd.padalinys_id "
            + "LEFT JOIN Rezervacija rz ON rz.vienetas_id = i.id AND rz.būsena = 'AKTYVI'";

    public static final String MOVEMENT_SQL = "SELECT m.id AS id, m.seq AS seq, m.laikas AS ts, m.tipas AS type, m.vienetas_id AS item_id, "
            + "i.turto_kodas AS asset_code, i.pavadinimas AS item_name, dk.numeris AS document, m.pastaba AS note, "
            + "fr.vardas_pavardė AS from_name, fr.padalinys_id AS from_dept, "
            + "tt.vardas_pavardė AS to_name, tt.padalinys_id AS to_dept, tdp.pavadinimas AS to_dept_name, "
            + "ac.vardas_pavardė AS actor_name "
            + "FROM JudėjimoĮrašas m "
            + "JOIN InventoriausVienetas i ON i.id = m.vienetas_id "
            + "JOIN Darbuotojas ac ON ac.id = m.autorius_id "
            + "LEFT JOIN Darbuotojas fr ON fr.id = m.iš_darbuotojo_id "
            + "LEFT JOIN Darbuotojas tt ON tt.id = m.į_darbuotojo_id "
            + "LEFT JOIN Padalinys tdp ON tdp.id = tt.padalinys_id "
            + "LEFT JOIN Dokumentas dk ON dk.id = m.dokumentas_id";

    public static final String REQUEST_SQL = "SELECT r.id AS id, r.numeris AS number, r.priežastis AS reason, r.prioritetas AS priority, "
            + "r.būsena AS status, r.versija AS version, r.autorius_id AS author_id, au.vardas_pavardė AS author_name, "
            + "r.gavėjas_id AS recipient_id, gv.vardas_pavardė AS recipient_name, "
            + "r.padalinys_id AS department_id, dp.pavadinimas AS department_name, "
            + "r.kategorija_id AS category_id, k.pavadinimas AS category_name, r.sukurta AS created_at, "
            + "r.pateikta AS submitted_at, r.sprendimo_laikas AS decided_at, r.sprendėjas_id AS decided_by, "
            + "sp.vardas_pavardė AS decided_by_name, r.motyvas AS decision_reason, r.seq AS seq "
            + "FROM PriskyrimoUžklausa r "
            + "JOIN Darbuotojas au ON au.id = r.autorius_id "
            + "JOIN Darbuotojas gv ON gv.id = r.gavėjas_id "
            + "JOIN Padalinys dp ON dp.id = r.padalinys_id "
            + "JOIN Kategorija k ON k.id = r.kategorija_id "
            + "LEFT JOIN Darbuotojas sp ON sp.id = r.sprendėjas_id";

    public static final String ACT_SQL = "SELECT a.id AS id, a.numeris AS number, a.būsena AS status, a.užklausa_id AS request_id, "
            + "rq.numeris AS request_number, rq.padalinys_id AS department_id, "
            + "a.vienetas_id AS item_id, i.turto_kodas AS asset_code, i.pavadinimas AS item_name, i.serijinis_nr AS serial_no, "
            + "a.perdavėjas_id AS issuer_id, iss.vardas_pavardė AS issuer_name, "
            + "a.gavėjas_id AS recipient_id, rc.vardas_pavardė AS recipient_name, "
            + "a.sukurta AS created_at, a.pateikta AS sent_at, a.užbaigta AS completed_at, "
            + "a.anuliuota AS cancelled_at, a.anuliavimo_priežastis AS cancel_reason, "
            + "a.dokumentas_id AS doc_id, a.versija AS doc_version, a.seq AS seq "
            + "FROM PerdavimoAktas a "
            + "JOIN PriskyrimoUžklausa rq ON rq.id = a.užklausa_id "
            + "JOIN InventoriausVienetas i ON i.id = a.vienetas_id "
            + "JOIN Darbuotojas iss ON iss.id = a.perdavėjas_id "
            + "JOIN Darbuotojas rc ON rc.id = a.gavėjas_id";

    public static final String RETURN_SQL = "SELECT g.id AS id, g.numeris AS number, pr.vienetas_id AS item_id, i.turto_kodas AS asset_code, "
            + "i.pavadinimas AS item_name, g.autorius_id AS requester_id, au.vardas_pavardė AS requester_name, "
            + "au.padalinys_id AS requester_dept, g.priežastis AS reason, g.pageidaujama_data AS desired_date, "
            + "g.būsena AS status, g.pateikta AS created_at, gd.priėmėjas_id AS received_by, "
            + "pn.vardas_pavardė AS received_by_name, gd.priimta AS received_at, "
            + "gd.būklė AS condition_raw, gd.pastaba AS remark, g.versija AS version, g.seq AS seq "
            + "FROM GrąžinimoPrašymas g "
            + "JOIN Priskyrimas pr ON pr.id = g.priskyrimas_id "
            + "JOIN InventoriausVienetas i ON i.id = pr.vienetas_id "
            + "JOIN Darbuotojas au ON au.id = g.autorius_id "
            + "LEFT JOIN GrąžinimoDokumentas gd ON gd.prašymas_id = g.id "
            + "LEFT JOIN Darbuotojas pn ON pn.id = gd.priėmėjas_id";

    public static final String PO_SQL = "SELECT p.id AS id, p.numeris AS number, p.būsena AS status, p.užklausa_id AS request_id, "
            + "rq.numeris AS request_number, p.tiekėjas_id AS supplier_id, s.pavadinimas AS supplier_name, "
            + "p.sukurta AS created_at, p.užsakyta AS ordered_at, p.iniciatorius_id AS created_by, p.seq AS seq "
            + "FROM PirkimoUžsakymas p "
            + "JOIN Tiekėjas s ON s.id = p.tiekėjas_id "
            + "LEFT JOIN PriskyrimoUžklausa rq ON rq.id = p.užklausa_id";

    public static final String INVOICE_SQL = "SELECT s.id AS id, s.numeris AS number, s.data AS invoice_date, s.suma AS amount_cents, "
            + "s.apmokėjimo_būsena AS payment_status, s.apmokėjimo_data AS paid_date, "
            + "s.tiekėjas_id AS supplier_id, t.pavadinimas AS supplier_name, "
            + "s.užsakymas_id AS purchase_order_id, po.numeris AS order_number, s.seq AS seq "
            + "FROM Sąskaita s "
            + "JOIN Tiekėjas t ON t.id = s.tiekėjas_id "
            + "LEFT JOIN PirkimoUžsakymas po ON po.id = s.užsakymas_id";

    public static final String RESP_SQL = "SELECT a.id AS id, a.darbuotojas_id AS user_id, d.vardas_pavardė AS user_name, "
            + "a.apimtis AS scope_raw, a.padalinys_id AS department_id, dp.pavadinimas AS department_name, "
            + "a.pradžia AS valid_from, a.pabaiga AS valid_to, t.vardas_pavardė AS assigned_by_name, a.seq AS seq "
            + "FROM AtsakomybėsPaskyrimas a "
            + "JOIN Darbuotojas d ON d.id = a.darbuotojas_id "
            + "LEFT JOIN Padalinys dp ON dp.id = a.padalinys_id "
            + "LEFT JOIN Darbuotojas t ON t.id = a.tvirtintojas_id";

    public static final String NOTIF_SQL = "SELECT n.id AS id, n.raktas AS op_id, n.gavėjo_el_paštas AS recipient, n.tema AS subject, "
            + "n.tekstas AS body, n.būsena AS status, n.bandymų_skaičius AS attempts, n.sukurtas AS created_at, "
            + "n.kitas_bandymas AS next_try_at, n.seq AS seq, "
            + "(SELECT s.laikas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id AND s.rezultatas = 'OK' "
            + "  ORDER BY s.bandymo_nr DESC LIMIT 1) AS sent_at, "
            + "(SELECT s.klaidos_tekstas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id "
            + "  ORDER BY s.bandymo_nr DESC LIMIT 1) AS last_error "
            + "FROM Pranešimas n";

    // ---------------------------------------------------------------- vaizdai
    /** Akto vaizdas su patvirtinimais (tik jei dokumentas jau pateiktas). */
    public Map<String, Object> actView(Map<String, Object> r) {
        Map<String, Object> out = new LinkedHashMap<>(r);
        Object docId = out.remove("doc_id");
        Object docVersion = out.remove("doc_version");
        out.remove("seq");
        List<Map<String, Object>> conf = new ArrayList<>();
        if (docId != null) {
            for (Map<String, Object> c : db.all(
                    "SELECT p.šalies_vaidmuo AS party, p.šalis_id AS user_id, d.vardas_pavardė AS user_name, "
                            + "p.patvirtinta AS confirmed_at FROM DokumentoPatvirtinimas p "
                            + "JOIN Darbuotojas d ON d.id = p.šalis_id "
                            + "WHERE p.dokumentas_id = ? AND p.versija = ? ORDER BY p.patvirtinta", docId, docVersion)) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("party", "PERDAVĖJAS".equals(Row.s(c, "party")) ? "perdavejas" : "gavejas");
                m.put("user_id", c.get("user_id"));
                m.put("user_name", c.get("user_name"));
                m.put("confirmed_at", c.get("confirmed_at"));
                conf.add(m);
            }
        }
        out.put("confirmations", conf);
        return out;
    }

    public Map<String, Object> returnView(Map<String, Object> r) {
        Map<String, Object> out = new LinkedHashMap<>(r);
        Object raw = out.remove("condition_raw");
        out.remove("seq");
        out.put("condition", raw == null ? null : raw.toString().toLowerCase());
        return out;
    }

    public Map<String, Object> respView(Map<String, Object> r) {
        Map<String, Object> out = new LinkedHashMap<>(r);
        Object raw = out.remove("scope_raw");
        out.remove("seq");
        out.put("scope", raw.toString().toLowerCase());
        out.put("assigned_at", null);
        return out;
    }

    public Map<String, Object> poView(Map<String, Object> r) {
        Map<String, Object> out = new LinkedHashMap<>(r);
        out.remove("seq");
        Map<String, Object> t = db.one("SELECT COALESCE(SUM(kiekis), 0) AS q, COALESCE(SUM(gautas_kiekis), 0) AS g, "
                + "COALESCE(SUM(kiekis * vieneto_kaina), 0) AS total FROM PirkimoPozicija WHERE užsakymas_id = ?", out.get("id"));
        out.put("qty_ordered", Row.l(t, "q"));
        out.put("qty_received", Row.l(t, "g"));
        out.put("total_cents", Row.l(t, "total"));
        return out;
    }

    public boolean confirmedFor(Map<String, Object> act, String party) {
        return db.count("SELECT COUNT(*) FROM DokumentoPatvirtinimas WHERE dokumentas_id = ? AND versija = ? AND šalies_vaidmuo = ?",
                act.get("dokumentas_id"), act.get("versija"), party) > 0;
    }

    public Map<String, Object> mustGet(String table, String id, String msg) {
        Map<String, Object> r = db.one("SELECT * FROM " + table + " WHERE id = ?", id);
        if (r == null) throw ApiException.fail(404, msg);
        return r;
    }

    public Map<String, Object> activeCategory(Object v) {
        Map<String, Object> c = mustGet("Kategorija", Util.idOf(v, "Kategorija"), "Kategorija nerasta.");
        if (Row.l(c, "aktyvi") == 0) throw ApiException.fail(422, "Pasirinkta kategorija neaktyvi.");
        return c;
    }

    public Map<String, Object> activeSupplier(Object v) {
        Map<String, Object> s = mustGet("Tiekėjas", Util.idOf(v, "Tiekėjas"), "Tiekėjas nerastas.");
        if (Row.l(s, "aktyvus") == 0) throw ApiException.fail(422, "Pasirinktas tiekėjas neaktyvus.");
        return s;
    }

    public User getRecipient(User user, Object v) {
        User u = userById(Util.idOf(v, "Gavėjas"));
        if (u == null || !u.active() || !EMP.equals(u.role())) throw ApiException.fail(422, "Gavėjas turi būti aktyvus darbuotojas.");
        if (u.departmentId() == null || !u.departmentId().equals(user.departmentId())) {
            throw ApiException.fail(422, "Gavėjas turi būti jūsų padalinio darbuotojas.");
        }
        return u;
    }

    // ---------------------------------------------------------------- domeno veiksmai
    public void insertMovement(String type, String itemId, String actorId, String ts, String fromId, String toId,
                               String docId, Integer docVersion, String note) {
        db.exec("INSERT INTO JudėjimoĮrašas (id, operacijos_id, vienetas_id, autorius_id, dokumentas_id, versija, tipas, laikas, "
                        + "iš_darbuotojo_id, į_darbuotojo_id, pastaba) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                Util.uuid(), Util.uuid(), itemId, actorId, docId, docVersion, type, ts, fromId, toId, note);
    }

    /** Sukuria vienetus (FR16). Kiekvienas vienetas – atskiras įrašas su savo turto kodu. */
    public List<String> createUnits(User actor, String categoryId, String name, String location, int count,
                                    List<String> serials, String lineId, String docNumber) {
        String ts = Util.nowIso();
        String today = Util.vilniusToday();
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            String serial = serials != null && i < serials.size() ? serials.get(i) : null;
            if (serial != null && db.one("SELECT 1 AS x FROM InventoriausVienetas WHERE serijinis_nr = ?", serial) != null) {
                throw ApiException.fail(409, "Serijinis numeris „" + serial + "“ jau yra sistemoje.");
            }
            String id = Util.uuid();
            String code = db.nextNumber("InventoriausVienetas", "turto_kodas", "INV-", 5);
            db.exec("INSERT INTO InventoriausVienetas (id, turto_kodas, kategorija_id, sąskaita_id, pozicija_id, pavadinimas, "
                            + "serijinis_nr, vieta, būklė, būsena, gavimo_data, įsigijimo_data, vertė, versija) "
                            + "VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'TINKAMA', 'LAISVAS', ?, NULL, NULL, 1)",
                    id, code, categoryId, lineId, name, serial, location, today);
            insertMovement("REGISTRAVIMAS", id, actor.id(), ts, null, null, null, null,
                "Įregistruota gavus inventorių" + (docNumber != null ? " (" + docNumber + ")" : ""));
            ids.add(id);
        }
        return ids;
    }

    /** Perdavimas užbaigiamas, kai abi šalys patvirtino (FR11). Kviečiama transakcijoje. */
    public void completeAct(String actId, User actor) {
        Map<String, Object> act = mustGet("PerdavimoAktas", actId, "Perdavimo aktas nerastas.");
        Map<String, Object> rez = db.one("SELECT * FROM Rezervacija WHERE aktas_id = ? AND būsena = 'AKTYVI'", actId);
        Map<String, Object> it = mustGet("InventoriausVienetas", Row.s(act, "vienetas_id"), "Inventorius nerastas.");
        if (rez == null || !"REZERVUOTAS".equals(Row.s(it, "būsena"))) {
            throw ApiException.fail(409, "Inventoriaus būsena pasikeitė – perdavimas nebaigtas. Peržiūrėkite aktą.");
        }
        String ts = Util.nowIso();
        Map<String, Object> recipient = mustGet("Darbuotojas", Row.s(act, "gavėjas_id"), "Darbuotojas nerastas.");
        db.exec("UPDATE Rezervacija SET būsena = 'ATLAISVINTA', pabaiga = ? WHERE id = ?", ts, Row.s(rez, "id"));
        db.exec("INSERT INTO Priskyrimas (id, vienetas_id, darbuotojas_id, padalinys_id, aktas_id, pradžia, pabaiga) "
                        + "VALUES (?, ?, ?, ?, ?, ?, NULL)",
                Util.uuid(), Row.s(it, "id"), Row.s(act, "gavėjas_id"), Row.s(recipient, "padalinys_id"), actId, ts);
        db.exec("UPDATE InventoriausVienetas SET būsena = 'NAUDOJAMAS', versija = versija + 1 WHERE id = ?", Row.s(it, "id"));
        db.exec("UPDATE PerdavimoAktas SET būsena = 'UZBAIGTAS', užbaigta = ? WHERE id = ?", ts, actId);
        db.exec("UPDATE PriskyrimoUžklausa SET būsena = 'IVYKDYTA', versija = versija + 1 WHERE id = ?", Row.s(act, "užklausa_id"));
        insertMovement("PERDAVIMAS", Row.s(it, "id"), actor.id(), ts, Row.s(act, "perdavėjas_id"), Row.s(act, "gavėjas_id"),
                Row.s(act, "dokumentas_id"), Row.l(act, "versija") == 0 ? null : (int) Row.l(act, "versija"),
                "Perdavimas patvirtintas abiejų šalių");
        for (User f : activeUsersWithRole(FIN)) {
            mail.enqueue("PERD-" + actId + "-" + f.id(), addr(f), "Turto naudotojo pasikeitimas (" + Row.s(act, "numeris") + ")",
                    "Inventoriaus " + Row.s(it, "turto_kodas") + " naudotojas pakeistas.\nDokumentas: " + Row.s(act, "numeris") + ".\n"
                            + "Sistemoje: " + props.baseUrl() + "/#/aktai/" + actId
                            + "\n\nPranešimas sugeneruotas automatiškai. Turto sąrašas nesiunčiamas.");
        }
        audit.ok("UZBAIGTA", actor, "aktas", actId, Row.s(act, "numeris"));
    }

    public void notifyEvaluators(String rqId, String number) {
        for (User u : activeUsersWithRole(RESP)) {
            mail.enqueue("UZK-PATEIKTA-" + rqId + "-" + u.id(), addr(u), "Nauja priskyrimo užklausa " + number,
                    "Padalinio vadovo pateikta priskyrimo užklausa " + number + " laukia įvertinimo.\n"
                            + "Sistemoje: " + props.baseUrl() + "/#/uzklausos/" + rqId);
        }
    }

    /** Dokumento versija (1) su šalių duomenų kopija ir turinio maiša. */
    public void snapshotVersion(String docId, Map<String, Object> data, String ts) {
        try {
            String text = json.writeValueAsString(data);
            db.exec("INSERT INTO DokumentoVersija (dokumentas_id, versija, failo_vieta, turinio_maiša, šalių_duomenų_kopija, sukurta) "
                    + "VALUES (?, 1, NULL, ?, ?, ?)", docId, Util.sha256Hex(text), text, ts);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    public List<User> wrapUsers(List<Map<String, Object>> rows) {
        return rows.stream().map(Domain::toUser).toList();
    }

    public Map<String, Object> visibleActRow(User user, String id) {
        Map<String, Object> row = db.one(ACT_SQL + " WHERE a.id = ?", id);
        if (row == null) throw ApiException.fail(404, "Perdavimo aktas nerastas.");
        if (!actVisible(user, row)) throw ApiException.fail(404, "Perdavimo aktas nerastas arba jo peržiūrai neturite teisių.");
        return row;
    }
}
