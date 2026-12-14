package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.support.Maps;
import lt.ivis.support.Passwords;
import lt.ivis.support.Row;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.text.Collator;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Suvestinė, žinynai, vartotojų ir padalinių administravimas. */
@RestController
@Transactional
public class CatalogController extends Base {
    private static final Collator LT = Collator.getInstance(Locale.forLanguageTag("lt"));
    private final Passwords passwords;

    public CatalogController(Domain d, Passwords passwords) {
        super(d);
        this.passwords = passwords;
    }

    // ---------------------------------------------------------------- suvestinė
    @GetMapping("/api/dashboard")
    public Map<String, Object> dashboard(HttpServletRequest req) {
        User u = user(req);
        List<Map<String, Object>> tiles = new ArrayList<>();
        String today = Util.vilniusToday();
        switch (u.role()) {
            case Domain.EMP -> {
                tile(tiles, "Mano inventorius", db.count(
                        "SELECT COUNT(*) FROM Priskyrimas WHERE darbuotojas_id = ? AND pabaiga IS NULL", u.id()), "#/inventorius");
                tile(tiles, "Laukia mano gavimo patvirtinimo", db.count(
                        "SELECT COUNT(*) FROM PerdavimoAktas a WHERE a.gavėjas_id = ? AND a.būsena = 'LAUKIA_PATVIRTINIMO' "
                                + "AND NOT EXISTS (SELECT 1 FROM DokumentoPatvirtinimas p WHERE p.dokumentas_id = a.dokumentas_id "
                                + "AND p.versija = a.versija AND p.šalies_vaidmuo = 'GAVĖJAS')", u.id()), "#/aktai");
                tile(tiles, "Mano pateikti grąžinimo prašymai", db.count(
                        "SELECT COUNT(*) FROM GrąžinimoPrašymas WHERE autorius_id = ? AND būsena = 'PATEIKTAS'", u.id()), "#/grazinimai");
            }
            case Domain.HEAD -> {
                tile(tiles, "Padalinio užklausos", reqCount(u.departmentId(), null), "#/uzklausos");
                tile(tiles, "Laukia įvertinimo", reqCount(u.departmentId(), "PATEIKTA"), "#/uzklausos");
                tile(tiles, "Patvirtintos, laukia perdavimo", reqCount(u.departmentId(), "PATVIRTINTA"), "#/uzklausos");
                long n = db.all(Domain.ITEM_SQL).stream().filter(v -> Domain.itemVisible(u, v)).count();
                tile(tiles, "Padalinio inventorius", n, "#/inventorius");
            }
            case Domain.RESP -> {
                tile(tiles, "Laukia įvertinimo", db.count("SELECT COUNT(*) FROM PriskyrimoUžklausa WHERE būsena = 'PATEIKTA'"), "#/uzklausos");
                tile(tiles, "Aktai laukia patvirtinimo", db.count("SELECT COUNT(*) FROM PerdavimoAktas WHERE būsena = 'LAUKIA_PATVIRTINIMO'"), "#/aktai");
                tile(tiles, "Grąžinimo prašymų", db.count("SELECT COUNT(*) FROM GrąžinimoPrašymas WHERE būsena = 'PATEIKTAS'"), "#/grazinimai");
                tile(tiles, "Atviri pirkimo užsakymai", db.count(
                        "SELECT COUNT(*) FROM PirkimoUžsakymas WHERE būsena IN ('RENGIAMAS', 'UZSAKYTAS', 'DALINAI_GAUTAS')"), "#/pirkimai");
                tile(tiles, "Laisvas inventorius", db.count("SELECT COUNT(*) FROM InventoriausVienetas WHERE būsena = 'LAISVAS'"), "#/inventorius");
            }
            case Domain.FIN -> {
                tile(tiles, "Neapmokėtos sąskaitos", db.count("SELECT COUNT(*) FROM Sąskaita WHERE apmokėjimo_būsena = 'NEAPMOKETA'"), "#/saskaitos");
                tile(tiles, "Inventorius be įsigijimo sąskaitos", db.count("SELECT COUNT(*) FROM InventoriausVienetas WHERE sąskaita_id IS NULL"), "#/inventorius");
                tile(tiles, "Visas inventorius", db.count("SELECT COUNT(*) FROM InventoriausVienetas"), "#/inventorius");
            }
            case Domain.DIR -> {
                tile(tiles, "Naudojamas inventorius", db.count("SELECT COUNT(*) FROM InventoriausVienetas WHERE būsena = 'NAUDOJAMAS'"), "#/inventorius");
                tile(tiles, "Laisvas inventorius", db.count("SELECT COUNT(*) FROM InventoriausVienetas WHERE būsena = 'LAISVAS'"), "#/inventorius");
                tile(tiles, "Atviros užklausos", db.count("SELECT COUNT(*) FROM PriskyrimoUžklausa WHERE būsena IN ('PATEIKTA', 'PATVIRTINTA')"), "#/uzklausos");
                tile(tiles, "Aktyvios atsakomybės", db.count(
                        "SELECT COUNT(*) FROM AtsakomybėsPaskyrimas WHERE pradžia <= ? AND (pabaiga IS NULL OR pabaiga >= ?)", today, today), "#/atsakomybes");
            }
            case Domain.ADM -> {
                tile(tiles, "Aktyvūs vartotojai", d.activeUsers().size(), "#/admin/vartotojai");
                tile(tiles, "Nepavykę pranešimai", db.count("SELECT COUNT(*) FROM Pranešimas WHERE būsena = 'KLAIDA'"), "#/admin/pranesimai");
                String startToday = Util.isoOf(Util.localMidnight(today));
                tile(tiles, "Audito įrašai šiandien", db.count("SELECT COUNT(*) FROM AuditoĮrašas WHERE laikas >= ?", startToday), "#/admin/auditas");
            }
            default -> {
            }
        }
        return Maps.of("role", u.role(), "tiles", tiles);
    }

    private long reqCount(String depId, String status) {
        if (status == null) return db.count("SELECT COUNT(*) FROM PriskyrimoUžklausa WHERE padalinys_id = ?", depId);
        return db.count("SELECT COUNT(*) FROM PriskyrimoUžklausa WHERE padalinys_id = ? AND būsena = ?", depId, status);
    }

    private static void tile(List<Map<String, Object>> tiles, String label, long value, String link) {
        tiles.add(Maps.of("label", label, "value", value, "link", link));
    }

    // ---------------------------------------------------------------- žinynai
    @GetMapping("/api/departments")
    public Map<String, Object> departments() {
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> r : db.all("SELECT id, kodas AS code, pavadinimas AS name, aktyvus AS active FROM Padalinys")) {
            items.add(Maps.of("id", r.get("id"), "code", r.get("code"), "name", r.get("name"), "active", Row.b(r, "active")));
        }
        items.sort(byName());
        return Maps.of("items", items);
    }

    @GetMapping("/api/categories")
    public Map<String, Object> categories() {
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> r : db.all("SELECT id, kodas AS code, pavadinimas AS name, aprašymas AS description, aktyvi AS active FROM Kategorija")) {
            items.add(Maps.of("id", r.get("id"), "code", r.get("code"), "name", r.get("name"),
                    "description", r.get("description") == null ? "" : r.get("description"), "active", Row.b(r, "active")));
        }
        items.sort(byName());
        return Maps.of("items", items);
    }

    @PostMapping("/api/categories")
    public ResponseEntity<Map<String, Object>> createCategory(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        String code = Util.reqStr(in, "code", "Kodas", 16).toUpperCase();
        if (db.one("SELECT 1 AS x FROM Kategorija WHERE kodas = ?", code) != null) {
            throw ApiException.fail(409, "Tokia kategorijos kodas jau yra.");
        }
        String id = Util.uuid();
        String desc = Util.reqStr(in, "description", "Aprašymas", 500, false);
        db.exec("INSERT INTO Kategorija (id, kodas, pavadinimas, aprašymas, aktyvi) VALUES (?, ?, ?, ?, 1)",
                id, code, Util.reqStr(in, "name", "Pavadinimas", 120), desc == null ? "" : desc);
        audit.ok("SUKURTA", u, "kategorija", id, code);
        return created(Maps.of("id", id));
    }

    @PutMapping("/api/categories/{id}")
    public Map<String, Object> updateCategory(HttpServletRequest req, @PathVariable String id,
                                              @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> c = d.mustGet("Kategorija", Util.idOf(id, "Kategorija"), "Kategorija nerasta.");
        String name = orElse(Util.reqStr(in, "name", "Pavadinimas", 120, false), Row.s(c, "pavadinimas"));
        String desc = Util.reqStr(in, "description", "Aprašymas", 500, false);
        boolean active = has(in, "active") ? Util.flag(in.get("active"), false) : Row.l(c, "aktyvi") == 1;
        db.exec("UPDATE Kategorija SET pavadinimas = ?, aprašymas = ?, aktyvi = ? WHERE id = ?",
                name, desc != null ? desc : Row.s(c, "aprašymas"), active ? 1 : 0, Row.s(c, "id"));
        audit.ok("KEISTA", u, "kategorija", Row.s(c, "id"), null);
        return ok();
    }

    @GetMapping("/api/suppliers")
    public Map<String, Object> suppliers(HttpServletRequest req) {
        User u = user(req);
        d.needRole(u, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> s : db.all("SELECT id, įmonės_kodas AS company_code, pavadinimas AS name, "
                + "kontaktai AS contacts, aktyvus AS active FROM Tiekėjas")) {
            items.add(Maps.of("id", s.get("id"), "company_code", s.get("company_code"), "name", s.get("name"),
                    "contacts", s.get("contacts") == null ? "" : s.get("contacts"), "active", Row.b(s, "active")));
        }
        items.sort(byName());
        return Maps.of("items", items);
    }

    @PostMapping("/api/suppliers")
    public ResponseEntity<Map<String, Object>> createSupplier(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        String code = Util.reqStr(in, "company_code", "Įmonės kodas", 9);
        if (!code.matches("\\d{9}")) throw ApiException.fail(422, "Įmonės kodas – 9 skaitmenys.");
        if (db.one("SELECT 1 AS x FROM Tiekėjas WHERE įmonės_kodas = ?", code) != null) {
            throw ApiException.fail(409, "Tiekėjas su tokiu įmonės kodu jau yra.");
        }
        String id = Util.uuid();
        String contacts = Util.reqStr(in, "contacts", "Darbiniai kontaktai", 300, false);
        db.exec("INSERT INTO Tiekėjas (id, įmonės_kodas, pavadinimas, kontaktai, aktyvus) VALUES (?, ?, ?, ?, 1)",
                id, code, Util.reqStr(in, "name", "Pavadinimas", 160), contacts == null ? "" : contacts);
        audit.ok("SUKURTA", u, "tiekejas", id, code);
        return created(Maps.of("id", id));
    }

    @PutMapping("/api/suppliers/{id}")
    public Map<String, Object> updateSupplier(HttpServletRequest req, @PathVariable String id,
                                              @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> s = d.mustGet("Tiekėjas", Util.idOf(id, "Tiekėjas"), "Tiekėjas nerastas.");
        String name = orElse(Util.reqStr(in, "name", "Pavadinimas", 160, false), Row.s(s, "pavadinimas"));
        String contacts = Util.reqStr(in, "contacts", "Darbiniai kontaktai", 300, false);
        boolean active = has(in, "active") ? Util.flag(in.get("active"), false) : Row.l(s, "aktyvus") == 1;
        db.exec("UPDATE Tiekėjas SET pavadinimas = ?, kontaktai = ?, aktyvus = ? WHERE id = ?",
                name, contacts != null ? contacts : Row.s(s, "kontaktai"), active ? 1 : 0, Row.s(s, "id"));
        audit.ok("KEISTA", u, "tiekejas", Row.s(s, "id"), null);
        return ok();
    }

    @GetMapping("/api/users")
    public Map<String, Object> users(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        List<User> list = new ArrayList<>(d.activeUsers());
        String role = query.get("role");
        if (role != null) list.removeIf(x -> !role.equals(x.role()));
        if (Domain.HEAD.equals(u.role())) {
            list.removeIf(x -> !(u.departmentId() != null && u.departmentId().equals(x.departmentId()) && Domain.EMP.equals(x.role())));
        }
        List<Map<String, Object>> items = new ArrayList<>();
        for (User x : list) {
            items.add(Maps.of("id", x.id(), "full_name", x.fullName(), "role", x.role(), "department_id", x.departmentId()));
        }
        return Maps.of("items", items);
    }

    // ---------------------------------------------------------------- administravimas
    @GetMapping("/api/admin/users")
    public Map<String, Object> adminUsers(HttpServletRequest req) {
        d.needRole(user(req), Domain.ADM);
        List<User> all = new ArrayList<>(d.allUsers());
        all.sort(Comparator.comparing(User::username, Comparator.nullsFirst(Comparator.naturalOrder())));
        List<Map<String, Object>> items = new ArrayList<>();
        for (User x : all) {
            items.add(Maps.of("id", x.id(), "username", x.username(), "full_name", x.fullName(), "email", x.email(),
                    "role", x.role(), "department_id", x.departmentId(), "department_name", x.departmentName(),
                    "active", x.active(), "locked_until", x.lockedUntil()));
        }
        return Maps.of("items", items);
    }

    @PostMapping("/api/admin/users")
    public ResponseEntity<Map<String, Object>> createUser(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.ADM);
        String username = Util.reqStr(in, "username", "Prisijungimo vardas", 64);
        if (!username.matches("[A-Za-z0-9._-]{3,64}")) {
            throw ApiException.fail(422, "Prisijungimo vardas – 3–64 lotyniški simboliai, skaičiai, taškas arba brūkšnys.");
        }
        if (db.one("SELECT 1 AS x FROM Paskyra WHERE prisijungimas = ?", username) != null) {
            throw ApiException.fail(409, "Toks prisijungimo vardas jau yra.");
        }
        String role = checkRole(in.get("role"));
        String depId = d.departmentOrNull(in.get("department_id"));
        if ((Domain.EMP.equals(role) || Domain.HEAD.equals(role)) && depId == null) {
            throw ApiException.fail(422, "Darbuotojui ir padalinio vadovui nurodykite padalinį.");
        }
        String fullName = Util.reqStr(in, "full_name", "Vardas, pavardė", 120);
        String email = Util.reqStr(in, "email", "El. paštas", 120, false);
        String hash = passwords.hash(passwords.checkNew(in.get("password")));
        String id = Util.uuid();
        db.exec("INSERT INTO Darbuotojas (id, kodas, padalinys_id, vardas_pavardė, el_paštas, aktyvus) VALUES (?, ?, ?, ?, ?, 1)",
                id, db.nextNumber("Darbuotojas", "kodas", "DRB-", 4), depId, fullName, email);
        db.exec("INSERT INTO Paskyra (id, darbuotojas_id, rolė_id, prisijungimas, slaptažodžio_maiša, aktyvi, neteisingi_bandymai, užrakinta_iki) "
                + "VALUES (?, ?, ?, ?, ?, 1, 0, NULL)", Util.uuid(), id, d.roleId(role), username, hash);
        audit.ok("SUKURTA", u, "vartotojas", id, username);
        return created(Maps.of("id", id));
    }

    @PutMapping("/api/admin/users/{id}")
    public Map<String, Object> updateUser(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.ADM);
        User t = d.userById(Util.idOf(id, "Vartotojas"));
        if (t == null) throw ApiException.fail(404, "Vartotojas nerastas.");
        String role = has(in, "role") ? checkRole(in.get("role")) : t.role();
        String dep = has(in, "department_id") ? d.departmentOrNull(in.get("department_id")) : t.departmentId();
        boolean active = has(in, "active") ? Util.flag(in.get("active"), false) : t.active();
        if (t.id().equals(u.id()) && !active) throw ApiException.fail(422, "Negalite užblokuoti savo paskyros.");
        if ((Domain.EMP.equals(role) || Domain.HEAD.equals(role)) && dep == null) {
            throw ApiException.fail(422, "Darbuotojui ir padalinio vadovui nurodykite padalinį.");
        }
        String fullName = orElse(Util.reqStr(in, "full_name", "Vardas, pavardė", 120, false), t.fullName());
        String email = Util.reqStr(in, "email", "El. paštas", 120, false);
        db.exec("UPDATE Darbuotojas SET vardas_pavardė = ?, el_paštas = ?, padalinys_id = ?, aktyvus = ? WHERE id = ?",
                fullName, email != null ? email : t.email(), dep, active ? 1 : 0, t.id());
        db.exec("UPDATE Paskyra SET rolė_id = ?, aktyvi = ? WHERE darbuotojas_id = ?", d.roleId(role), active ? 1 : 0, t.id());
        if (truthy(in.get("unlock"))) {
            db.exec("UPDATE Paskyra SET neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE darbuotojas_id = ?", t.id());
        }
        if (!active) d.sessions().dropFor(t.id());
        audit.ok("KEISTA", u, "vartotojas", t.id(), active ? "" : "užblokuota");
        return ok();
    }

    @PostMapping("/api/admin/users/{id}/password")
    public Map<String, Object> resetPassword(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.ADM);
        User t = d.userById(Util.idOf(id, "Vartotojas"));
        if (t == null) throw ApiException.fail(404, "Vartotojas nerastas.");
        String hash = passwords.hash(passwords.checkNew(in.get("password")));
        db.exec("UPDATE Paskyra SET slaptažodžio_maiša = ?, neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE darbuotojas_id = ?", hash, t.id());
        d.sessions().dropFor(t.id());
        audit.ok("SLAPTAZODIS", u, "vartotojas", t.id(), "administratoriaus atstatymas");
        return ok();
    }

    @PostMapping("/api/admin/departments")
    public ResponseEntity<Map<String, Object>> createDepartment(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.ADM);
        String code = Util.reqStr(in, "code", "Kodas", 16).toUpperCase();
        if (db.one("SELECT 1 AS x FROM Padalinys WHERE kodas = ?", code) != null) throw ApiException.fail(409, "Padalinio kodas jau egzistuoja.");
        String id = Util.uuid();
        db.exec("INSERT INTO Padalinys (id, kodas, pavadinimas, vadovas_id, aktyvus) VALUES (?, ?, ?, NULL, 1)",
                id, code, Util.reqStr(in, "name", "Pavadinimas", 120));
        audit.ok("SUKURTA", u, "padalinys", id, code);
        return created(Maps.of("id", id));
    }

    @PutMapping("/api/admin/departments/{id}")
    public Map<String, Object> updateDepartment(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.ADM);
        Map<String, Object> dep = d.mustGet("Padalinys", Util.idOf(id, "Padalinys"), "Padalinys nerastas.");
        String name = orElse(Util.reqStr(in, "name", "Pavadinimas", 120, false), Row.s(dep, "pavadinimas"));
        boolean active = has(in, "active") ? Util.flag(in.get("active"), false) : Row.l(dep, "aktyvus") == 1;
        db.exec("UPDATE Padalinys SET pavadinimas = ?, aktyvus = ? WHERE id = ?", name, active ? 1 : 0, Row.s(dep, "id"));
        audit.ok("KEISTA", u, "padalinys", Row.s(dep, "id"), null);
        return ok();
    }

    // ---------------------------------------------------------------- pagalbinės
    private static String orElse(String v, String def) {
        return v == null ? def : v;
    }

    private static Comparator<Map<String, Object>> byName() {
        return (a, b) -> LT.compare(String.valueOf(a.get("name")), String.valueOf(b.get("name")));
    }

}
