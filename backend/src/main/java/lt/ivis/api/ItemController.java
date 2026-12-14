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
import java.util.List;
import java.util.Map;

/** Inventorius (U2, U6): sąrašas, kortelė, registravimas, įsigijimo duomenys. */
@RestController
@Transactional
public class ItemController extends Base {
    static final String[][] ITEM_CSV = {{"asset_code", "Turto kodas"}, {"name", "Pavadinimas"}, {"category", "Kategorija"},
            {"serial_no", "Serijinis nr."}, {"status", "Būsena"}, {"holder_name", "Naudotojas"},
            {"department_name", "Padalinys"}, {"location", "Vieta"}, {"acquired_on", "Įsigijimo data"}, {"value_eur", "Vertė (EUR)"}};

    public ItemController(Domain d) {
        super(d);
    }

    @GetMapping("/api/items")
    public Object list(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> list = new ArrayList<>();
        for (Map<String, Object> v : db.all(Domain.ITEM_SQL)) if (Domain.itemVisible(u, v)) list.add(v);
        String q = query.get("q");
        if (q != null && !q.isBlank()) {
            String s = q.trim().toLowerCase();
            list.removeIf(it -> !java.util.Arrays.asList(Row.s(it, "asset_code"), Row.s(it, "name"), Row.s(it, "serial_no")).stream()
                    .anyMatch(x -> x != null && x.toLowerCase().contains(s)));
        }
        String catId = query.get("category_id");
        if (catId != null && !catId.isBlank()) {
            String cid = Util.idOf(catId, "Kategorija");
            list.removeIf(it -> !cid.equals(Row.s(it, "category_id")));
        }
        String status = query.get("status");
        if (status != null && !status.isEmpty()) {
            if (!Domain.ITEM_STATUS.contains(status)) throw ApiException.fail(422, "Neteisinga būsena.");
            list.removeIf(it -> !status.equals(Row.s(it, "status")));
        }
        String key = switch (String.valueOf(query.get("sort"))) {
            case "name", "status", "acquired_on" -> query.get("sort");
            default -> "asset_code";
        };
        int dir = "desc".equals(query.get("dir")) ? -1 : 1;
        list.sort((a, b) -> {
            int c = Util.cmp(a.get(key), b.get(key)) * dir;
            return c != 0 ? c : Util.cmp(Row.s(a, "asset_code"), Row.s(b, "asset_code"));
        });
        if ("csv".equals(query.get("format"))) {
            audit.ok("EKSPORTAS", u, "inventorius", null, list.size() + " įrašų");
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Map<String, Object> v : list) {
                Map<String, Object> r = new java.util.HashMap<>(v);
                r.put("value_eur", v.get("value_cents") == null ? "" : Util.eurPlain(Row.l(v, "value_cents")));
                r.put("acquired_on", v.get("acquired_on") == null ? "" : v.get("acquired_on"));
                rows.add(r);
            }
            return Csv.reply(rows, ITEM_CSV, "inventorius.csv");
        }
        return Maps.of("items", list);
    }

    @PostMapping("/api/items")
    public ResponseEntity<Map<String, Object>> register(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> cat = d.activeCategory(in.get("category_id"));
        String name = Util.reqStr(in, "name", "Pavadinimas", 120);
        String location = Util.reqStr(in, "location", "Vieta", 120);
        int count = Util.reqInt(in.get("count"), "Kiekis", 1, 200);
        List<String> serials = Util.parseSerials(in.get("serials"), count);
        List<String> ids = d.createUnits(u, Row.s(cat, "id"), name, location, count, serials, null, null);
        audit.ok("REGISTRUOTA", u, "inventorius", ids.get(0), count + " vnt.");
        return created(Maps.of("ids", ids));
    }

    @GetMapping("/api/items/{id}")
    public Map<String, Object> detail(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> it = db.one(Domain.ITEM_SQL + " WHERE i.id = ?", Util.idOf(id, "Inventoriaus vienetas"));
        if (it == null) throw ApiException.fail(404, "Inventoriaus vienetas nerastas.");
        if (!Domain.itemVisible(u, it)) {
            throw ApiException.fail(404, "Inventoriaus vienetas nerastas arba jo peržiūrai neturite teisių.");
        }
        List<Map<String, Object>> movements = db.all(Domain.MOVEMENT_SQL + " WHERE m.vienetas_id = ? ORDER BY m.laikas DESC, m.seq DESC",
                Row.s(it, "id"));
        Map<String, Object> openReturn = db.one(Domain.RETURN_SQL
                + " JOIN Priskyrimas pr2 ON pr2.id = g.priskyrimas_id WHERE g.būsena = 'PATEIKTAS' AND pr2.vienetas_id = ?", Row.s(it, "id"));
        Map<String, Object> openAct = db.one("SELECT a.id AS id, a.numeris AS number, a.būsena AS status FROM PerdavimoAktas a "
                + "WHERE a.vienetas_id = ? AND a.būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO')", Row.s(it, "id"));
        List<Map<String, Object>> mv = new ArrayList<>();
        for (Map<String, Object> m : movements) mv.add(Maps.plain(m));
        return Maps.of("item", it, "movements", mv,
                "open_return", openReturn == null ? null : d.returnView(openReturn), "open_act", openAct);
    }

    /** Įsigijimo duomenys (FIN): sąskaita, data, vertė. */
    @PostMapping("/api/items/{id}/acquisition")
    public Map<String, Object> acquisition(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.FIN);
        Map<String, Object> it = d.mustGet("InventoriausVienetas", Util.idOf(id, "Inventoriaus vienetas"), "Inventoriaus vienetas nerastas.");
        Object invoiceId = Row.s(it, "sąskaita_id");
        Object raw = in.get("invoice_id");
        if (raw != null && !"".equals(raw)) {
            invoiceId = d.mustGet("Sąskaita", Util.idOf(raw, "Sąskaita"), "Sąskaita nerasta.").get("id");
        }
        String acquired = in.get("acquired_on") != null && !"".equals(in.get("acquired_on"))
                ? Util.reqDate(in, "acquired_on", "Įsigijimo data") : Row.s(it, "įsigijimo_data");
        Object value = in.get("value_eur") != null && !"".equals(in.get("value_eur"))
                ? Util.eurToCents(in.get("value_eur"), "Vertė (EUR)") : Row.l(it, "vertė");
        db.exec("UPDATE InventoriausVienetas SET sąskaita_id = ?, įsigijimo_data = ?, vertė = ?, versija = versija + 1 WHERE id = ?",
                invoiceId, acquired, value, Row.s(it, "id"));
        audit.ok("KEISTA", u, "inventorius", Row.s(it, "id"), "įsigijimo duomenys");
        return ok();
    }
}
