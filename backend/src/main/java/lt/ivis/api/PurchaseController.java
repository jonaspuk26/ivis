package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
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
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Pirkimo užsakymai (U7, FR17, FR25), sąskaitos (FR26), atsakomybės (FR28). */
@RestController
@Transactional
public class PurchaseController extends Base {

    public PurchaseController(Domain d) {
        super(d);
    }

    // ================================================================ pirkimo užsakymai
    @GetMapping("/api/purchase-orders")
    public Map<String, Object> listOrders(HttpServletRequest req) {
        User u = user(req);
        d.needRole(u, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> p : db.all(Domain.PO_SQL + " ORDER BY p.seq DESC")) items.add(d.poView(p));
        return Maps.of("items", items);
    }

    @PostMapping("/api/purchase-orders")
    public ResponseEntity<Map<String, Object>> createOrder(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> supplier = d.activeSupplier(in.get("supplier_id"));
        String requestId = null;
        Object rqRaw = in.get("request_id");
        if (rqRaw != null && !"".equals(rqRaw)) {
            Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(rqRaw, "Užklausa"), "Užklausa nerasta.");
            if (!"PATVIRTINTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(422, "Pirkimo poreikį galima sieti tik su patvirtinta užklausa.");
            requestId = Row.s(rq, "id");
        }
        Object rawLines = in.get("lines");
        if (!(rawLines instanceof List<?> lines) || lines.isEmpty()) throw ApiException.fail(422, "Pridėkite bent vieną poziciją.");
        if (lines.size() > 50) throw ApiException.fail(422, "Užsakyme – daugiausiai 50 pozicijų.");
        List<Map<String, Object>> parsed = new ArrayList<>();
        for (int i = 0; i < lines.size(); i++) {
            if (!(lines.get(i) instanceof Map<?, ?> raw)) throw ApiException.fail(422, "Pozicija " + (i + 1) + ": neteisingi duomenys.");
            @SuppressWarnings("unchecked")
            Map<String, Object> ln = (Map<String, Object>) raw;
            Map<String, Object> p = new java.util.LinkedHashMap<>();
            p.put("categoryId", Row.s(d.activeCategory(ln.get("category_id")), "id"));
            p.put("description", Util.reqStr(ln, "description", "Pozicija " + (i + 1) + ": pavadinimas", 200));
            p.put("qty", Util.reqInt(ln.get("qty"), "Pozicija " + (i + 1) + ": kiekis", 1, 500));
            p.put("price", Util.eurToCents(ln.get("unit_price_eur"), "Pozicija " + (i + 1) + ": vieneto kaina (EUR)"));
            parsed.add(p);
        }
        String id = Util.uuid();
        String number = db.nextNumber("PirkimoUžsakymas", "numeris", "PIR-", 4);
        db.exec("INSERT INTO PirkimoUžsakymas (id, numeris, užklausa_id, iniciatorius_id, tiekėjas_id, būsena, sukurta, užsakyta) "
                + "VALUES (?, ?, ?, ?, ?, 'RENGIAMAS', ?, NULL)", id, number, requestId, u.id(), Row.s(supplier, "id"), Util.nowIso());
        for (Map<String, Object> p : parsed) {
            db.exec("INSERT INTO PirkimoPozicija (id, užsakymas_id, kategorija_id, aprašymas, kiekis, gautas_kiekis, vieneto_kaina) "
                    + "VALUES (?, ?, ?, ?, ?, 0, ?)", Util.uuid(), id, p.get("categoryId"), p.get("description"), p.get("qty"), p.get("price"));
        }
        audit.ok("SUKURTA", u, "pirkimas", id, number);
        return created(Maps.of("id", id, "number", number));
    }

    @GetMapping("/api/purchase-orders/{id}")
    public Map<String, Object> orderDetail(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> po = db.one(Domain.PO_SQL + " WHERE p.id = ?", Util.idOf(id, "Pirkimo užsakymas"));
        if (po == null) throw ApiException.fail(404, "Pirkimo užsakymas nerastas.");
        List<Map<String, Object>> lines = db.all("SELECT l.id AS id, l.kategorija_id AS category_id, k.pavadinimas AS category_name, "
                + "l.aprašymas AS description, l.kiekis AS qty_ordered, l.gautas_kiekis AS qty_received, "
                + "l.vieneto_kaina AS unit_price_cents, l.kiekis * l.vieneto_kaina AS line_total_cents "
                + "FROM PirkimoPozicija l JOIN Kategorija k ON k.id = l.kategorija_id WHERE l.užsakymas_id = ? ORDER BY l.seq",
                Row.s(po, "id"));
        List<Map<String, Object>> invoices = db.all(Domain.INVOICE_SQL + " WHERE s.užsakymas_id = ?", Row.s(po, "id"));
        return Maps.of("order", d.poView(po), "lines", lines, "invoices", invoices);
    }

    @PostMapping("/api/purchase-orders/{id}/order")
    public Map<String, Object> placeOrder(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needResponsible(u);
        Map<String, Object> po = d.mustGet("PirkimoUžsakymas", Util.idOf(id, "Pirkimo užsakymas"), "Pirkimo užsakymas nerastas.");
        if (!"RENGIAMAS".equals(Row.s(po, "būsena"))) throw ApiException.fail(409, "Užsakymas jau užsakytas arba atšauktas.");
        db.exec("UPDATE PirkimoUžsakymas SET būsena = 'UZSAKYTAS', užsakyta = ? WHERE id = ?", Util.nowIso(), Row.s(po, "id"));
        audit.ok("UZSAKYTA", u, "pirkimas", Row.s(po, "id"), Row.s(po, "numeris"));
        return ok();
    }

    @PostMapping("/api/purchase-orders/{id}/cancel")
    public Map<String, Object> cancelOrder(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needResponsible(u);
        Map<String, Object> po = d.mustGet("PirkimoUžsakymas", Util.idOf(id, "Pirkimo užsakymas"), "Pirkimo užsakymas nerastas.");
        long received = db.count("SELECT COALESCE(SUM(gautas_kiekis), 0) FROM PirkimoPozicija WHERE užsakymas_id = ?", Row.s(po, "id"));
        String st = Row.s(po, "būsena");
        if (!("RENGIAMAS".equals(st) || ("UZSAKYTAS".equals(st) && received == 0))) {
            throw ApiException.fail(409, "Užsakymo atšaukti nebegalima.");
        }
        db.exec("UPDATE PirkimoUžsakymas SET būsena = 'ATSAUKTAS' WHERE id = ?", Row.s(po, "id"));
        audit.ok("ATSAUKTA", u, "pirkimas", Row.s(po, "id"), Row.s(po, "numeris"));
        return ok();
    }

    @PostMapping("/api/purchase-orders/{id}/receive")
    public ResponseEntity<Map<String, Object>> receiveGoods(HttpServletRequest req, @PathVariable String id,
                                                            @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> po = d.mustGet("PirkimoUžsakymas", Util.idOf(id, "Pirkimo užsakymas"), "Pirkimo užsakymas nerastas.");
        String st = Row.s(po, "būsena");
        if (!"UZSAKYTAS".equals(st) && !"DALINAI_GAUTAS".equals(st)) {
            throw ApiException.fail(409, "Gavimą galima registruoti tik užsakytam užsakymui.");
        }
        Map<String, Object> line = db.one("SELECT * FROM PirkimoPozicija WHERE id = ? AND užsakymas_id = ?",
                Util.idOf(in.get("line_id"), "Pozicija"), Row.s(po, "id"));
        if (line == null) throw ApiException.fail(422, "Pozicija nerasta šiame užsakyme.");
        long remaining = Row.l(line, "kiekis") - Row.l(line, "gautas_kiekis");
        int count = Util.toInt(in.get("count"), "Gautas kiekis");
        if (count < 1 || count > remaining) {
            throw ApiException.fail(422, "Gauti galima " + remaining + " vnt. (užsakyta " + Row.l(line, "kiekis")
                    + ", jau gauta " + Row.l(line, "gautas_kiekis") + ").");
        }
        String location = Util.reqStr(in, "location", "Vieta", 120);
        List<String> serials = Util.parseSerials(in.get("serials"), count);
        List<String> ids = d.createUnits(u, Row.s(line, "kategorija_id"), Row.s(line, "aprašymas"), location, count, serials,
                Row.s(line, "id"), Row.s(po, "numeris"));
        db.exec("UPDATE PirkimoPozicija SET gautas_kiekis = gautas_kiekis + ? WHERE id = ?", count, Row.s(line, "id"));
        long open = db.count("SELECT COUNT(*) FROM PirkimoPozicija WHERE užsakymas_id = ? AND gautas_kiekis < kiekis", Row.s(po, "id"));
        String status = open == 0 ? "GAUTAS" : "DALINAI_GAUTAS";
        db.exec("UPDATE PirkimoUžsakymas SET būsena = ? WHERE id = ?", status, Row.s(po, "id"));
        audit.ok("REGISTRUOTA", u, "pirkimas", Row.s(po, "id"), count + " vnt. gavimas");
        return created(Maps.of("ids", ids, "status", status));
    }

    // ================================================================ sąskaitos
    @GetMapping("/api/invoices")
    public Map<String, Object> listInvoices(HttpServletRequest req) {
        User u = user(req);
        d.needRole(u, Domain.FIN, Domain.DIR);
        return Maps.of("items", db.all(Domain.INVOICE_SQL + " ORDER BY s.seq DESC"));
    }

    @PostMapping("/api/invoices")
    public ResponseEntity<Map<String, Object>> createInvoice(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.FIN);
        Map<String, Object> supplier = d.mustGet("Tiekėjas", Util.idOf(in.get("supplier_id"), "Tiekėjas"), "Tiekėjas nerastas.");
        String number = Util.reqStr(in, "number", "Sąskaitos numeris", 64);
        String date = Util.reqDate(in, "invoice_date", "Sąskaitos data");
        long amount = Util.eurToCents(in.get("amount_eur"), "Suma (EUR)");
        String poId = null;
        if (truthy(in.get("purchase_order_id"))) {
            poId = Row.s(d.mustGet("PirkimoUžsakymas", Util.idOf(in.get("purchase_order_id"), "Užsakymas"), "Užsakymas nerastas."), "id");
        }
        if (db.count("SELECT COUNT(*) FROM Sąskaita WHERE tiekėjas_id = ? AND numeris = ?", Row.s(supplier, "id"), number) > 0) {
            throw ApiException.fail(409, "Tokia sąskaita šiam tiekėjui jau įregistruota.");
        }
        String id = Util.uuid();
        db.exec("INSERT INTO Sąskaita (id, tiekėjas_id, užsakymas_id, numeris, data, suma, apmokėjimo_būsena, apmokėjimo_data) "
                + "VALUES (?, ?, ?, ?, ?, ?, 'NEAPMOKETA', NULL)", id, Row.s(supplier, "id"), poId, number, date, amount);
        audit.ok("SUKURTA", u, "saskaita", id, number);
        return created(Maps.of("id", id));
    }

    @PostMapping("/api/invoices/{id}/pay")
    public Map<String, Object> payInvoice(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.FIN);
        Map<String, Object> inv = d.mustGet("Sąskaita", Util.idOf(id, "Sąskaita"), "Sąskaita nerasta.");
        if (!"NEAPMOKETA".equals(Row.s(inv, "apmokėjimo_būsena"))) throw ApiException.fail(409, "Sąskaita jau apmokėta.");
        String paid = Util.reqDate(in, "paid_date", "Apmokėjimo data");
        db.exec("UPDATE Sąskaita SET apmokėjimo_būsena = 'APMOKETA', apmokėjimo_data = ? WHERE id = ?", paid, Row.s(inv, "id"));
        audit.ok("APMOKETA", u, "saskaita", Row.s(inv, "id"), Row.s(inv, "numeris"));
        return ok();
    }

    // ================================================================ atsakomybės
    @GetMapping("/api/responsibilities")
    public Map<String, Object> listResponsibilities(HttpServletRequest req) {
        User u = user(req);
        d.needRole(u, Domain.DIR);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> r : db.all(Domain.RESP_SQL + " ORDER BY a.seq DESC")) items.add(d.respView(r));
        return Maps.of("items", items);
    }

    @PostMapping("/api/responsibilities")
    public ResponseEntity<Map<String, Object>> assignResponsibility(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.DIR);
        User target = d.userById(Util.idOf(in.get("user_id"), "Darbuotojas"));
        if (target == null || !target.active() || !Domain.RESP.equals(target.role())) {
            throw ApiException.fail(422, "Atsakomybę galima priskirti tik aktyviam atsakingo asmens rolės vartotojui.");
        }
        String scopeRaw = Util.idOf(in.get("scope"), "Sritis");
        if (!"padalinys".equals(scopeRaw) && !"visa_sritis".equals(scopeRaw)) throw ApiException.fail(422, "Pasirinkite atsakomybės sritį.");
        String scope = "padalinys".equals(scopeRaw) ? "PADALINYS" : "VISA_SRITIS";
        String depId = "PADALINYS".equals(scope)
                ? Row.s(d.mustGet("Padalinys", Util.idOf(in.get("department_id"), "Padalinys"), "Padalinys nerastas."), "id") : null;
        String from = Util.reqDate(in, "valid_from", "Galioja nuo");
        String to = Util.reqDate(in, "valid_to", "Galioja iki", false);
        if (to != null && to.compareTo(from) <= 0) throw ApiException.fail(422, "Galiojimo pabaiga turi būti vėlesnė už pradžią.");
        long overlap = db.count("SELECT COUNT(*) FROM AtsakomybėsPaskyrimas WHERE apimtis = ? "
                + "AND IFNULL(padalinys_id, '') = IFNULL(?, '') AND pradžia <= ? AND (pabaiga IS NULL OR pabaiga >= ?)",
                scope, depId, to != null ? to : "9999-12-31", from);
        if (overlap > 0) throw ApiException.fail(409, "Tos pačios srities paskyrimai persidengia.");
        String id = Util.uuid();
        db.exec("INSERT INTO AtsakomybėsPaskyrimas (id, darbuotojas_id, apimtis, padalinys_id, pradžia, pabaiga, tvirtintojas_id) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?)", id, target.id(), scope, depId, from, to, u.id());
        audit.ok("SUKURTA", u, "atsakomybe", id, target.username());
        return created(Maps.of("id", id));
    }

    @PostMapping("/api/responsibilities/{id}/end")
    public Map<String, Object> endResponsibility(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.DIR);
        Map<String, Object> r = d.mustGet("AtsakomybėsPaskyrimas", Util.idOf(id, "Paskyrimas"), "Paskyrimas nerastas.");
        String end = Util.reqDate(in, "valid_to", "Galioja iki", false);
        if (end == null) end = Util.vilniusToday();
        if (end.compareTo(Row.s(r, "pradžia")) < 0) throw ApiException.fail(422, "Pabaigos data negali būti ankstesnė už pradžią.");
        db.exec("UPDATE AtsakomybėsPaskyrimas SET pabaiga = ? WHERE id = ?", end, Row.s(r, "id"));
        audit.ok("KEISTA", u, "atsakomybe", Row.s(r, "id"), "galioja iki " + end);
        return ok();
    }
}
