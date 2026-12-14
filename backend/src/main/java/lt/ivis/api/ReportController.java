package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.support.Csv;
import lt.ivis.support.Maps;
import lt.ivis.support.Row;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Ataskaitos (FR18–FR20), auditas (PF04, FR34) ir pranešimų eilė (administratoriui). */
@RestController
@Transactional
public class ReportController extends Base {
    static final String[][] ASSIGNED_CSV = {{"assigned_at", "Perduota (Vilnius)"}, {"document", "Aktas"}, {"asset_code", "Turto kodas"},
            {"item_name", "Pavadinimas"}, {"category", "Kategorija"}, {"serial_no", "Serijinis nr."},
            {"holder_name", "Naudotojas"}, {"department_name", "Padalinys"}};
    static final String[][] MOVE_CSV = {{"ts", "Laikas (Vilnius)"}, {"type", "Tipas"}, {"asset_code", "Turto kodas"},
            {"item_name", "Pavadinimas"}, {"from_name", "Iš"}, {"to_name", "Kam"}, {"document", "Dokumentas"},
            {"note", "Pastaba"}, {"actor_name", "Atliko"}};

    public ReportController(Domain d) {
        super(d);
    }

    /** Padalinio vadovas mato tik savo padalinį; kiti – pasirinktą arba visus. */
    private String deptFilter(User u, Map<String, String> q) {
        if (Domain.HEAD.equals(u.role())) return u.departmentId();
        String dep = q.get("department_id");
        return dep != null && !dep.isBlank() ? Util.idOf(dep, "Padalinys") : null;
    }

    @GetMapping("/api/reports/assigned")
    public Object assigned(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        String day = query.get("date") != null && !query.get("date").isBlank()
                ? Util.parseDate(query.get("date"), "Data") : Util.vilniusToday();
        String end = Util.isoOf(Util.localMidnight(Util.addDays(day, 1)));
        String dep = deptFilter(u, query);
        Map<String, Map<String, Object>> items = new HashMap<>();
        for (Map<String, Object> it : db.all(Domain.ITEM_SQL)) items.put(Row.s(it, "id"), it);
        Map<String, Map<String, Object>> last = new LinkedHashMap<>();   // paskutinis judėjimas kiekvienam vienetui iki pabaigos
        for (Map<String, Object> m : db.all(Domain.MOVEMENT_SQL + " WHERE m.laikas < ? ORDER BY m.laikas, m.seq", end)) {
            last.put(Row.s(m, "item_id"), m);
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> m : last.values()) {
            if (!"PERDAVIMAS".equals(Row.s(m, "type"))) continue;
            Map<String, Object> it = items.getOrDefault(Row.s(m, "item_id"), Map.of());
            Map<String, Object> r = Maps.of("assigned_at", m.get("ts"), "document", m.get("document"),
                    "asset_code", it.get("asset_code"), "item_name", it.get("name"), "category", it.get("category"),
                    "serial_no", it.get("serial_no"), "holder_name", m.get("to_name"),
                    "department_id", m.get("to_dept"), "department_name", m.get("to_dept_name"));
            if (dep == null || dep.equals(r.get("department_id"))) rows.add(r);
        }
        rows.sort((a, b) -> Util.cmp(a.get("asset_code"), b.get("asset_code")));
        if ("csv".equals(query.get("format"))) {
            audit.ok("EKSPORTAS", u, "ataskaita", null, "priskirtas turtas " + day);
            List<Map<String, Object>> csvRows = new ArrayList<>();
            for (Map<String, Object> r : rows) {
                Map<String, Object> c = new HashMap<>(r);
                c.put("assigned_at", Util.fmtVilnius(Row.s(r, "assigned_at")));
                csvRows.add(c);
            }
            return Csv.reply(csvRows, ASSIGNED_CSV, "priskirtas-turtas.csv");
        }
        return Maps.of("date", day, "items", rows);
    }

    @GetMapping("/api/reports/movements")
    public Object movements(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> qo = new HashMap<>(query);
        String from = Util.reqDate(qo, "from", "Data nuo");
        String to = Util.reqDate(qo, "to", "Data iki");
        if (to.compareTo(from) < 0) throw ApiException.fail(422, "„Data iki“ negali būti ankstesnė už „Data nuo“.");
        String start = Util.isoOf(Util.localMidnight(from));
        String end = Util.isoOf(Util.localMidnight(Util.addDays(to, 1)));   // pabaigos riba neįtraukiama (FR19)
        String dep = deptFilter(u, query);
        List<Map<String, Object>> views = new ArrayList<>(db.all(Domain.MOVEMENT_SQL + " WHERE m.laikas >= ? AND m.laikas < ?", start, end));
        String type = query.get("type");
        if (type != null && !type.isEmpty()) views.removeIf(m -> !type.equals(Row.s(m, "type")));
        if (dep != null) views.removeIf(v -> !(dep.equals(Row.s(v, "from_dept")) || dep.equals(Row.s(v, "to_dept"))));
        views.sort((a, b) -> {
            int c = Util.cmp(Row.s(b, "ts"), Row.s(a, "ts"));
            return c != 0 ? c : Long.compare(Row.l(b, "seq"), Row.l(a, "seq"));
        });
        Map<String, Long> counts = new LinkedHashMap<>();
        for (Map<String, Object> v : views) counts.merge(Row.s(v, "type"), 1L, Long::sum);
        if ("csv".equals(query.get("format"))) {
            audit.ok("EKSPORTAS", u, "ataskaita", null, "judėjimas " + from + "–" + to);
            List<Map<String, Object>> csvRows = new ArrayList<>();
            for (Map<String, Object> v : views) {
                Map<String, Object> c = new HashMap<>(v);
                c.put("ts", Util.fmtVilnius(Row.s(v, "ts")));
                csvRows.add(c);
            }
            return Csv.reply(csvRows, MOVE_CSV, "judejimas.csv");
        }
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> v : views) items.add(Maps.plain(v));
        return Maps.of("from", from, "to", to, "counts", counts, "items", items);
    }

    // ================================================================ auditas ir pranešimai (administratoriui)
    @GetMapping("/api/admin/audit")
    public Map<String, Object> auditLog(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.ADM);
        List<String> where = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        if (query.get("from") != null) {
            where.add("a.laikas >= ?");
            args.add(Util.isoOf(Util.localMidnight(Util.parseDate(query.get("from"), "Nuo"))));
        }
        if (query.get("to") != null) {
            where.add("a.laikas < ?");
            args.add(Util.isoOf(Util.localMidnight(Util.addDays(Util.parseDate(query.get("to"), "Iki"), 1))));
        }
        String sql = "SELECT a.id AS id, a.laikas AS ts, p.prisijungimas AS username, a.veiksmas AS action, "
                + "a.objekto_tipas AS object_type, a.objekto_id AS object_id, a.rezultatas AS result, a.detalės AS details "
                + "FROM AuditoĮrašas a LEFT JOIN Paskyra p ON p.id = a.paskyra_id "
                + (where.isEmpty() ? "" : "WHERE " + String.join(" AND ", where)) + " ORDER BY a.seq DESC";
        List<Map<String, Object>> list = new ArrayList<>(db.all(sql, args.toArray()));
        String q = query.get("q");
        if (q != null && !q.isEmpty()) {
            String s = q.toLowerCase();
            list.removeIf(a -> !java.util.Arrays.asList(Row.s(a, "username"), Row.s(a, "action"), Row.s(a, "object_id"), Row.s(a, "details")).stream()
                    .anyMatch(v -> v != null && v.toLowerCase().contains(s)));
        }
        return Maps.of("items", list.subList(0, Math.min(500, list.size())));
    }

    @GetMapping("/api/admin/notifications")
    public Map<String, Object> notifications(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.ADM);
        String status = query.get("status");
        String base = "SELECT n.id AS id, n.raktas AS op_id, n.gavėjo_el_paštas AS recipient, n.tema AS subject, "
                + "n.tekstas AS body, n.būsena AS status, n.bandymų_skaičius AS attempts, n.sukurtas AS created_at, "
                + "n.kitas_bandymas AS next_try_at, n.seq AS seq, "
                + "(SELECT s.laikas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id AND s.rezultatas = 'OK' "
                + "  ORDER BY s.bandymo_nr DESC LIMIT 1) AS sent_at, "
                + "(SELECT s.klaidos_tekstas FROM SiuntimoBandymas s WHERE s.pranešimas_id = n.id "
                + "  ORDER BY s.bandymo_nr DESC LIMIT 1) AS last_error FROM Pranešimas n";
        List<Map<String, Object>> items = status != null && !status.isEmpty()
                ? db.all(base + " WHERE n.būsena = ? ORDER BY n.seq DESC LIMIT 300", status)
                : db.all(base + " ORDER BY n.seq DESC LIMIT 300");
        Map<String, Long> counts = new LinkedHashMap<>();
        counts.put("LAUKIA", 0L);
        counts.put("ISSIUSTA", 0L);
        counts.put("KLAIDA", 0L);
        for (Map<String, Object> r : db.all("SELECT būsena AS s, COUNT(*) AS c FROM Pranešimas GROUP BY būsena")) {
            counts.put(Row.s(r, "s"), Row.l(r, "c"));
        }
        return Maps.of("items", items, "counts", counts);
    }

    @PostMapping("/api/admin/notifications/{id}/retry")
    public Map<String, Object> retry(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.ADM);
        Map<String, Object> n = d.mustGet("Pranešimas", Util.idOf(id, "Pranešimas"), "Pranešimas nerastas.");
        if (!"KLAIDA".equals(Row.s(n, "būsena"))) throw ApiException.fail(409, "Pakartoti galima tik nepavykusius pranešimus.");
        db.exec("UPDATE Pranešimas SET būsena = 'LAUKIA', bandymų_skaičius = 0, kitas_bandymas = ? WHERE id = ?", Util.nowIso(), Row.s(n, "id"));
        audit.ok("PAKARTOTA", u, "pranesimas", Row.s(n, "id"), null);
        return ok();
    }

    @PostMapping("/api/admin/notifications/flush")
    public ResponseEntity<Map<String, Object>> flush(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        d.needRole(u, Domain.ADM);
        boolean force = Util.flag(body(b).get("force"), false);
        Map<String, Object> r = mail.processOutbox(force);
        audit.ok("SIUNTIMAS", u, "pranesimas", null, r.toString());
        return ResponseEntity.ok(r);
    }
}
