package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.support.Maps;
import lt.ivis.support.Row;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Priskyrimo užklausos (U1, U8), perdavimo aktai (U3, U4), grąžinimai (U5). */
@RestController
@Transactional
public class RequestController extends Base {

    public RequestController(Domain d) {
        super(d);
    }

    // ================================================================ užklausos
    @GetMapping("/api/requests")
    public Map<String, Object> listRequests(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> list = new ArrayList<>();
        for (Map<String, Object> r : db.all(Domain.REQUEST_SQL + " ORDER BY r.seq DESC")) if (Domain.requestVisible(u, r)) list.add(r);
        String status = query.get("status");
        if (status != null) {
            if (!Domain.REQ_STATUS.contains(status)) throw ApiException.fail(422, "Neteisinga būsena.");
            list.removeIf(r -> !status.equals(Row.s(r, "status")));
        }
        return Maps.of("items", list);
    }

    @PostMapping("/api/requests")
    public ResponseEntity<Map<String, Object>> createRequest(HttpServletRequest req, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.HEAD);
        User recipient = d.getRecipient(u, in.get("recipient_id"));
        Map<String, Object> cat = d.activeCategory(in.get("category_id"));
        String reason = Util.reqStr(in, "reason", "Poreikio priežastis", 500);
        String priority = Base.checkPriority(in.get("priority") == null ? "itprastas" : in.get("priority"));
        boolean submit = Util.flag(in.get("submit"), false);
        String ts = Util.nowIso();
        String id = Util.uuid();
        String number = db.nextNumber("PriskyrimoUžklausa", "numeris", "UZK-", 4);
        db.exec("INSERT INTO PriskyrimoUžklausa (id, numeris, autorius_id, gavėjas_id, padalinys_id, kategorija_id, priežastis, "
                        + "prioritetas, būsena, sukurta, pateikta, sprendėjas_id, sprendimo_laikas, motyvas, versija) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 1)",
                id, number, u.id(), recipient.id(), u.departmentId(), Row.s(cat, "id"), reason, priority,
                submit ? "PATEIKTA" : "SUKURTA", ts, submit ? ts : null);
        if (submit) d.notifyEvaluators(id, number);
        audit.ok(submit ? "PATEIKTA" : "SUKURTA", u, "uzklausa", id, number);
        return created(Maps.of("id", id, "number", number));
    }

    @GetMapping("/api/requests/{id}")
    public Map<String, Object> requestDetail(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> rq = db.one(Domain.REQUEST_SQL + " WHERE r.id = ?", Util.idOf(id, "Užklausa"));
        if (rq == null) throw ApiException.fail(404, "Užklausa nerasta.");
        if (!Domain.requestVisible(u, rq)) throw ApiException.fail(404, "Užklausa nerasta arba jos peržiūrai neturite teisių.");
        List<Map<String, Object>> acts = db.all("SELECT a.id AS id, a.numeris AS number, a.būsena AS status, a.vienetas_id AS item_id, "
                + "i.turto_kodas AS asset_code, a.sukurta AS created_at, a.užbaigta AS completed_at "
                + "FROM PerdavimoAktas a JOIN InventoriausVienetas i ON i.id = a.vienetas_id "
                + "WHERE a.užklausa_id = ? ORDER BY a.seq DESC", Row.s(rq, "id"));
        List<Map<String, Object>> orders = db.all("SELECT id, numeris AS number, būsena AS status, sukurta AS created_at "
                + "FROM PirkimoUžsakymas WHERE užklausa_id = ? ORDER BY seq DESC", Row.s(rq, "id"));
        return Maps.of("request", rq, "acts", acts, "orders", orders);
    }

    @PutMapping("/api/requests/{id}")
    public Map<String, Object> updateRequest(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.HEAD);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!u.id().equals(Row.s(rq, "autorius_id"))) throw ApiException.fail(403, "Galite keisti tik savo užklausas.");
        if (!"SUKURTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(409, "Pateiktos užklausos turinio keisti negalima.");
        if (Util.toInt(in.get("expected_version"), "Versija") != Row.l(rq, "versija")) {
            throw ApiException.fail(409, "Užklausa jau pakeista. Atnaujinkite puslapį ir bandykite dar kartą.");
        }
        User recipient = d.getRecipient(u, in.get("recipient_id"));
        Map<String, Object> cat = d.activeCategory(in.get("category_id"));
        String reason = Util.reqStr(in, "reason", "Poreikio priežastis", 500);
        String priority = Base.checkPriority(in.get("priority") == null ? "itprastas" : in.get("priority"));
        db.exec("UPDATE PriskyrimoUžklausa SET gavėjas_id = ?, kategorija_id = ?, priežastis = ?, prioritetas = ?, versija = versija + 1 WHERE id = ?",
                recipient.id(), Row.s(cat, "id"), reason, priority, Row.s(rq, "id"));
        audit.ok("KEISTA", u, "uzklausa", Row.s(rq, "id"), Row.s(rq, "numeris"));
        return Maps.of("ok", true, "version", Row.l(rq, "versija") + 1);
    }

    @PostMapping("/api/requests/{id}/submit")
    public Map<String, Object> submitRequest(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.HEAD);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!u.id().equals(Row.s(rq, "autorius_id"))) throw ApiException.fail(403, "Galite pateikti tik savo užklausas.");
        if (!"SUKURTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(409, "Užklausa jau pateikta arba jos pateikti negalima.");
        db.exec("UPDATE PriskyrimoUžklausa SET būsena = 'PATEIKTA', pateikta = ?, versija = versija + 1 WHERE id = ?", Util.nowIso(), Row.s(rq, "id"));
        d.notifyEvaluators(Row.s(rq, "id"), Row.s(rq, "numeris"));
        audit.ok("PATEIKTA", u, "uzklausa", Row.s(rq, "id"), Row.s(rq, "numeris"));
        return ok();
    }

    @PostMapping("/api/requests/{id}/approve")
    public Map<String, Object> approveRequest(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needResponsible(u);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!"PATEIKTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(409, "Užklausa nėra pateikta vertinimui.");
        db.exec("UPDATE PriskyrimoUžklausa SET būsena = 'PATVIRTINTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = NULL, "
                + "versija = versija + 1 WHERE id = ?", u.id(), Util.nowIso(), Row.s(rq, "id"));
        User author = d.userById(Row.s(rq, "autorius_id"));
        String num = Row.s(rq, "numeris");
        if (author != null) {
            mail.enqueue("UZK-OK-" + Row.s(rq, "id"), Domain.addr(author), "Užklausa " + num + " patvirtinta",
                    "Jūsų priskyrimo užklausa " + num + " patvirtinta.\nSistemoje: " + props.baseUrl() + "/#/uzklausos/" + Row.s(rq, "id"));
        }
        audit.ok("PATVIRTINTA", u, "uzklausa", Row.s(rq, "id"), num);
        return ok();
    }

    @PostMapping("/api/requests/{id}/reject")
    public Map<String, Object> rejectRequest(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!"PATEIKTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(409, "Užklausa nėra pateikta vertinimui.");
        String reason = Util.reqStr(in, "reason", "Atmetimo motyvas", 500);
        db.exec("UPDATE PriskyrimoUžklausa SET būsena = 'ATMESTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = ?, "
                + "versija = versija + 1 WHERE id = ?", u.id(), Util.nowIso(), reason, Row.s(rq, "id"));
        User author = d.userById(Row.s(rq, "autorius_id"));
        String num = Row.s(rq, "numeris");
        if (author != null) {
            mail.enqueue("UZK-ATM-" + Row.s(rq, "id"), Domain.addr(author), "Užklausa " + num + " atmesta",
                    "Jūsų priskyrimo užklausa " + num + " atmesta.\nMotyvas: " + reason
                            + "\nSistemoje: " + props.baseUrl() + "/#/uzklausos/" + Row.s(rq, "id"));
        }
        audit.ok("ATMESTA", u, "uzklausa", Row.s(rq, "id"), reason);
        return ok();
    }

    @PostMapping("/api/requests/{id}/cancel")
    public Map<String, Object> cancelRequest(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.HEAD);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!u.id().equals(Row.s(rq, "autorius_id"))) throw ApiException.fail(403, "Galite atšaukti tik savo užklausas.");
        boolean hasActs = db.count("SELECT COUNT(*) FROM PerdavimoAktas WHERE užklausa_id = ?", Row.s(rq, "id")) > 0;
        String st = Row.s(rq, "būsena");
        boolean allowed = "SUKURTA".equals(st) || "PATEIKTA".equals(st) || ("PATVIRTINTA".equals(st) && !hasActs);
        if (!allowed) throw ApiException.fail(409, "Šios užklausos atšaukti nebegalima.");
        db.exec("UPDATE PriskyrimoUžklausa SET būsena = 'ATSAUKTA', sprendėjas_id = ?, sprendimo_laikas = ?, motyvas = ?, "
                + "versija = versija + 1 WHERE id = ?", u.id(), Util.nowIso(), Util.reqStr(in, "reason", "Priežastis", 500, false), Row.s(rq, "id"));
        audit.ok("ATSAUKTA", u, "uzklausa", Row.s(rq, "id"), Row.s(rq, "numeris"));
        return ok();
    }

    // ================================================================ perdavimo aktai
    @PostMapping("/api/requests/{id}/acts")
    public ResponseEntity<Map<String, Object>> createAct(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Util.idOf(id, "Užklausa"), "Užklausa nerasta.");
        if (!"PATVIRTINTA".equals(Row.s(rq, "būsena"))) throw ApiException.fail(409, "Perdavimo aktą galima rengti tik patvirtintai užklausai.");
        if (db.count("SELECT COUNT(*) FROM PerdavimoAktas WHERE užklausa_id = ? AND būsena IN ('RENGIAMAS', 'LAUKIA_PATVIRTINIMO')",
                Row.s(rq, "id")) > 0) {
            throw ApiException.fail(409, "Šiai užklausai jau yra aktyvus perdavimo aktas.");
        }
        Map<String, Object> it = db.one("SELECT * FROM InventoriausVienetas WHERE id = ?", Util.idOf(in.get("item_id"), "Inventoriaus vienetas"));
        if (it == null) throw ApiException.fail(422, "Inventoriaus vienetas nerastas.");
        if (!Row.s(it, "kategorija_id").equals(Row.s(rq, "kategorija_id"))) {
            throw ApiException.fail(422, "Vienetas nepriklauso užklausoje nurodytai kategorijai.");
        }
        User recipient = d.userById(Row.s(rq, "gavėjas_id"));
        if (recipient == null || !recipient.active()) throw ApiException.fail(422, "Gavėjas nebeaktyvus.");
        // Rezervavimas (FR07, FR08, ND03): būsena tikrinama ir keičiama vienoje transakcijoje.
        if (!"LAISVAS".equals(Row.s(it, "būsena"))
                || db.count("SELECT COUNT(*) FROM Rezervacija WHERE vienetas_id = ? AND būsena = 'AKTYVI'", Row.s(it, "id")) > 0) {
            throw ApiException.fail(409, "Inventorius nėra laisvas. Pasirinkite kitą vienetą.");
        }
        String ts = Util.nowIso();
        String actId = Util.uuid();
        String number = db.nextNumber("PerdavimoAktas", "numeris", "AKT-", 4);
        db.exec("INSERT INTO PerdavimoAktas (id, numeris, užklausa_id, vienetas_id, perdavėjas_id, gavėjas_id, dokumentas_id, versija, "
                + "būsena, sukurta, pateikta, užbaigta, anuliuota, anuliavimo_priežastis) "
                + "VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'RENGIAMAS', ?, NULL, NULL, NULL, NULL)",
                actId, number, Row.s(rq, "id"), Row.s(it, "id"), u.id(), recipient.id(), ts);
        db.exec("INSERT INTO Rezervacija (id, aktas_id, vienetas_id, rezervuotojas_id, pradžia, pabaiga, būsena) "
                + "VALUES (?, ?, ?, ?, ?, NULL, 'AKTYVI')", Util.uuid(), actId, Row.s(it, "id"), u.id(), ts);
        db.exec("UPDATE InventoriausVienetas SET būsena = 'REZERVUOTAS', versija = versija + 1 WHERE id = ?", Row.s(it, "id"));
        audit.ok("SUKURTA", u, "aktas", actId, number + ", " + Row.s(it, "turto_kodas"));
        return created(Maps.of("id", actId, "number", number));
    }

    @GetMapping("/api/acts")
    public Map<String, Object> listActs(HttpServletRequest req) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> r : db.all(Domain.ACT_SQL + " ORDER BY a.seq DESC")) {
            if (Domain.actVisible(u, r)) items.add(d.actView(r));
        }
        return Maps.of("items", items);
    }

    @GetMapping("/api/acts/{id}")
    public Map<String, Object> actDetail(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        return Maps.of("act", d.actView(d.visibleActRow(u, Util.idOf(id, "Aktas"))));
    }

    @GetMapping("/api/acts/{id}/print")
    public ResponseEntity<byte[]> printAct(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> v = d.actView(d.visibleActRow(u, Util.idOf(id, "Aktas")));
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "html", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline")
                .body(renderActHtml(v).getBytes(StandardCharsets.UTF_8));
    }

    @PostMapping("/api/acts/{id}/send")
    public Map<String, Object> sendAct(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.RESP);
        Map<String, Object> a = d.mustGet("PerdavimoAktas", Util.idOf(id, "Aktas"), "Perdavimo aktas nerastas.");
        if (!u.id().equals(Row.s(a, "perdavėjas_id"))) throw ApiException.fail(403, "Aktą šalims gali pateikti jį parengęs atsakingas asmuo.");
        if (!"RENGIAMAS".equals(Row.s(a, "būsena"))) throw ApiException.fail(409, "Aktas jau pateiktas šalims arba anuliuotas.");
        Map<String, Object> rq = d.mustGet("PriskyrimoUžklausa", Row.s(a, "užklausa_id"), "Užklausa nerasta.");
        Map<String, Object> it = d.mustGet("InventoriausVienetas", Row.s(a, "vienetas_id"), "Inventorius nerastas.");
        User issuer = d.userById(Row.s(a, "perdavėjas_id"));
        User recipient = d.userById(Row.s(a, "gavėjas_id"));
        String ts = Util.nowIso();
        String docId = Util.uuid();
        String number = Row.s(a, "numeris");
        db.exec("INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, 'PERDAVIMO_AKTAS', ?, ?)",
                docId, number, u.id(), ts);
        d.snapshotVersion(docId, Maps.of("aktas", number, "užklausa", Row.s(rq, "numeris"),
                "turto_kodas", Row.s(it, "turto_kodas"), "pavadinimas", Row.s(it, "pavadinimas"),
                "serijinis_nr", Row.s(it, "serijinis_nr"),
                "perdavėjas", issuer == null ? null : issuer.fullName(),
                "gavėjas", recipient == null ? null : recipient.fullName()), ts);
        db.exec("UPDATE PerdavimoAktas SET būsena = 'LAUKIA_PATVIRTINIMO', pateikta = ?, dokumentas_id = ?, versija = 1 WHERE id = ?",
                ts, docId, Row.s(a, "id"));
        if (recipient != null) {
            mail.enqueue("AKT-SIUNT-" + Row.s(a, "id"), Domain.addr(recipient), "Perdavimo aktas " + number + ": patvirtinkite gavimą",
                    "Jums perduodamas inventorius pagal aktą " + number + ".\nPatvirtinkite gavimą sistemoje: "
                            + props.baseUrl() + "/#/aktai/" + Row.s(a, "id"));
        }
        audit.ok("PATEIKTA", u, "aktas", Row.s(a, "id"), number);
        return Maps.of("act", d.actView(db.one(Domain.ACT_SQL + " WHERE a.id = ?", Row.s(a, "id"))));
    }

    @PostMapping("/api/acts/{id}/confirm")
    public Map<String, Object> confirmAct(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        Map<String, Object> a = d.mustGet("PerdavimoAktas", Util.idOf(id, "Aktas"), "Perdavimo aktas nerastas.");
        String party;
        if (u.id().equals(Row.s(a, "perdavėjas_id"))) {
            d.needRole(u, Domain.RESP);
            party = "PERDAVĖJAS";
        } else if (u.id().equals(Row.s(a, "gavėjas_id"))) {
            party = "GAVĖJAS";
        } else {
            throw ApiException.fail(403, "Šio akto patvirtinti negalite.");
        }
        if (!"LAUKIA_PATVIRTINIMO".equals(Row.s(a, "būsena"))) throw ApiException.fail(409, "Aktas dar nepateiktas šalims arba jau užbaigtas.");
        // Idempotencija (NJ04): pakartotinis patvirtinimas nesukuria antro įrašo.
        if (!d.confirmedFor(a, party)) {
            db.exec("INSERT INTO DokumentoPatvirtinimas (id, dokumentas_id, versija, šalis_id, šalies_vaidmuo, būdas, patvirtinta) "
                    + "VALUES (?, ?, ?, ?, ?, 'SISTEMA', ?)", Util.uuid(), Row.s(a, "dokumentas_id"), Row.l(a, "versija"), u.id(), party, Util.nowIso());
            audit.ok("PATVIRTINTA", u, "aktas", Row.s(a, "id"), party);
        }
        long total = db.count("SELECT COUNT(*) FROM DokumentoPatvirtinimas WHERE dokumentas_id = ? AND versija = ?",
                Row.s(a, "dokumentas_id"), Row.l(a, "versija"));
        if (total == 2) d.completeAct(Row.s(a, "id"), u);
        Map<String, Object> row = db.one(Domain.ACT_SQL + " WHERE a.id = ?", Row.s(a, "id"));
        return Maps.of("act", d.actView(row), "completed", "UZBAIGTAS".equals(Row.s(row, "status")));
    }

    @PostMapping("/api/acts/{id}/cancel")
    public Map<String, Object> cancelAct(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.RESP);
        Map<String, Object> a = d.mustGet("PerdavimoAktas", Util.idOf(id, "Aktas"), "Perdavimo aktas nerastas.");
        if (!u.id().equals(Row.s(a, "perdavėjas_id"))) throw ApiException.fail(403, "Aktą gali anuliuoti jį parengęs atsakingas asmuo.");
        if (!Domain.ACT_OPEN.contains(Row.s(a, "būsena"))) throw ApiException.fail(409, "Užbaigto arba jau anuliuoto akto anuliuoti nebegalima.");
        String reason = Util.reqStr(in, "reason", "Anuliavimo priežastis", 500);
        String ts = Util.nowIso();
        int released = db.exec("UPDATE Rezervacija SET būsena = 'ATLAISVINTA', pabaiga = ? WHERE aktas_id = ? AND būsena = 'AKTYVI'", ts, Row.s(a, "id"));
        if (released > 0) {
            db.exec("UPDATE InventoriausVienetas SET būsena = 'LAISVAS', versija = versija + 1 WHERE id = ?", Row.s(a, "vienetas_id"));
        }
        db.exec("UPDATE PerdavimoAktas SET būsena = 'ANULIUOTAS', anuliuota = ?, anuliavimo_priežastis = ? WHERE id = ?", ts, reason, Row.s(a, "id"));
        User rec = d.userById(Row.s(a, "gavėjas_id"));
        if (rec != null) {
            mail.enqueue("AKT-ANUL-" + Row.s(a, "id"), Domain.addr(rec), "Perdavimo aktas " + Row.s(a, "numeris") + " anuliuotas",
                    "Perdavimo aktas " + Row.s(a, "numeris") + " anuliuotas.\nPriežastis: " + reason);
        }
        audit.ok("ANULIUOTA", u, "aktas", Row.s(a, "id"), reason);
        return Maps.of("act", d.actView(db.one(Domain.ACT_SQL + " WHERE a.id = ?", Row.s(a, "id"))));
    }

    // ================================================================ grąžinimai
    @GetMapping("/api/returns")
    public Map<String, Object> listReturns(HttpServletRequest req, @RequestParam Map<String, String> query) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> r : db.all(Domain.RETURN_SQL + " ORDER BY g.seq DESC")) {
            if (!Domain.returnVisible(u, r)) continue;
            if (query.get("status") != null && !query.get("status").equals(Row.s(r, "status"))) continue;
            items.add(d.returnView(r));
        }
        return Maps.of("items", items);
    }

    @GetMapping("/api/returns/{id}")
    public Map<String, Object> returnDetail(HttpServletRequest req, @PathVariable String id) {
        User u = user(req);
        d.needRole(u, Domain.EMP, Domain.HEAD, Domain.RESP, Domain.FIN, Domain.DIR);
        Map<String, Object> r = db.one(Domain.RETURN_SQL + " WHERE g.id = ?", Util.idOf(id, "Grąžinimas"));
        if (r == null) throw ApiException.fail(404, "Grąžinimo prašymas nerastas.");
        if (!Domain.returnVisible(u, r)) {
            throw ApiException.fail(404, "Grąžinimo prašymas nerastas arba jo peržiūrai neturite teisių.");
        }
        return Maps.of("ret", d.returnView(r));
    }

    @PostMapping("/api/items/{id}/returns")
    public ResponseEntity<Map<String, Object>> createReturn(HttpServletRequest req, @PathVariable String id,
                                                            @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.EMP);
        Map<String, Object> it = d.mustGet("InventoriausVienetas", Util.idOf(id, "Inventoriaus vienetas"), "Inventoriaus vienetas nerastas.");
        Map<String, Object> pr = db.one("SELECT * FROM Priskyrimas WHERE vienetas_id = ? AND pabaiga IS NULL", Row.s(it, "id"));
        if (pr == null || !u.id().equals(Row.s(pr, "darbuotojas_id"))) throw ApiException.fail(404, "Inventorius nerastas arba jis jums nepriskirtas.");
        if (!"NAUDOJAMAS".equals(Row.s(it, "būsena"))) throw ApiException.fail(409, "Grąžinti galima tik naudojamą inventorių.");
        if (db.count("SELECT COUNT(*) FROM GrąžinimoPrašymas WHERE priskyrimas_id = ? AND būsena = 'PATEIKTAS'", Row.s(pr, "id")) > 0) {
            throw ApiException.fail(409, "Šiam inventoriui jau pateiktas grąžinimo prašymas.");
        }
        String reason = Util.reqStr(in, "reason", "Grąžinimo priežastis", 500);
        String desired = Util.reqDate(in, "desired_date", "Pageidaujama data", false);
        String rid = Util.uuid();
        String number = db.nextNumber("GrąžinimoPrašymas", "numeris", "GR-", 4);
        db.exec("INSERT INTO GrąžinimoPrašymas (id, numeris, priskyrimas_id, autorius_id, priežastis, pageidaujama_data, pateikta, būsena, versija) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, 'PATEIKTAS', 1)", rid, number, Row.s(pr, "id"), u.id(), reason, desired, Util.nowIso());
        for (User r : d.activeUsersWithRole(Domain.RESP)) {
            mail.enqueue("GR-NAUJAS-" + rid + "-" + r.id(), Domain.addr(r), "Grąžinimo prašymas " + number,
                    "Gautas grąžinimo prašymas " + number + " (inventorius " + Row.s(it, "turto_kodas") + ").\nSistemoje: "
                            + props.baseUrl() + "/#/grazinimai/" + rid);
        }
        audit.ok("SUKURTA", u, "grazinimas", rid, number);
        return created(Maps.of("id", rid, "number", number));
    }

    @PutMapping("/api/returns/{id}")
    public Map<String, Object> updateReturn(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needRole(u, Domain.EMP);
        Map<String, Object> rt = d.mustGet("GrąžinimoPrašymas", Util.idOf(id, "Grąžinimas"), "Grąžinimo prašymas nerastas.");
        if (!u.id().equals(Row.s(rt, "autorius_id"))) throw ApiException.fail(403, "Galite keisti tik savo prašymus.");
        if (!"PATEIKTAS".equals(Row.s(rt, "būsena"))) throw ApiException.fail(409, "Prašymas jau priimtas – keisti nebegalima.");
        if (Util.toInt(in.get("expected_version"), "Versija") != Row.l(rt, "versija")) {
            throw ApiException.fail(409, "Prašymas jau pakeistas. Atnaujinkite puslapį.");
        }
        String reason = Util.reqStr(in, "reason", "Grąžinimo priežastis", 500);
        String desired = Util.reqDate(in, "desired_date", "Pageidaujama data", false);
        db.exec("UPDATE GrąžinimoPrašymas SET priežastis = ?, pageidaujama_data = ?, versija = versija + 1 WHERE id = ?",
                reason, desired, Row.s(rt, "id"));
        audit.ok("KEISTA", u, "grazinimas", Row.s(rt, "id"), Row.s(rt, "numeris"));
        return Maps.of("ok", true, "version", Row.l(rt, "versija") + 1);
    }

    @PostMapping("/api/returns/{id}/receive")
    public Map<String, Object> receiveReturn(HttpServletRequest req, @PathVariable String id, @RequestBody(required = false) Map<String, Object> b) {
        User u = user(req);
        Map<String, Object> in = body(b);
        d.needResponsible(u);
        Map<String, Object> rt = d.mustGet("GrąžinimoPrašymas", Util.idOf(id, "Grąžinimas"), "Grąžinimo prašymas nerastas.");
        if (!"PATEIKTAS".equals(Row.s(rt, "būsena"))) throw ApiException.fail(409, "Grąžinimas jau užbaigtas.");
        Map<String, Object> pr = d.mustGet("Priskyrimas", Row.s(rt, "priskyrimas_id"), "Priskyrimas nerastas.");
        Map<String, Object> it = db.one("SELECT * FROM InventoriausVienetas WHERE id = ?", Row.s(pr, "vienetas_id"));
        if (it == null || !"NAUDOJAMAS".equals(Row.s(it, "būsena")) || Row.s(pr, "pabaiga") != null
                || !Row.s(pr, "darbuotojas_id").equals(Row.s(rt, "autorius_id"))) {
            throw ApiException.fail(409, "Inventoriaus būsena nebeatitinka grąžinimo prašymo.");
        }
        String cond = Util.idOf(in.get("condition"), "Būklė");
        if (!"tinkama".equals(cond) && !"sugadinta".equals(cond)) throw ApiException.fail(422, "Pasirinkite inventoriaus būklę.");
        String condDb = "tinkama".equals(cond) ? "TINKAMA" : "SUGADINTA";
        String remark = Util.reqStr(in, "remark", "Pastaba", 500, false);
        String ts = Util.nowIso();
        String docId = Util.uuid();
        String number = Row.s(rt, "numeris");
        db.exec("INSERT INTO Dokumentas (id, numeris, tipas, autorius_id, sukurtas) VALUES (?, ?, 'GRAZINIMO_DOKUMENTAS', ?, ?)",
                docId, number, u.id(), ts);
        d.snapshotVersion(docId, Maps.of("prašymas", number, "turto_kodas", Row.s(it, "turto_kodas"),
                "būklė", condDb, "priėmėjas", u.fullName()), ts);
        db.exec("INSERT INTO GrąžinimoDokumentas (id, prašymas_id, priėmėjas_id, dokumentas_id, versija, būklė, pastaba, priimta) "
                + "VALUES (?, ?, ?, ?, 1, ?, ?, ?)", Util.uuid(), Row.s(rt, "id"), u.id(), docId, condDb, remark, ts);
        // D3 gyvavimo ciklas: priskyrimas nutraukiamas; vienetas – LAISVAS (tinkamas) arba SUGADINTAS.
        db.exec("UPDATE Priskyrimas SET pabaiga = ? WHERE id = ?", ts, Row.s(pr, "id"));
        db.exec("UPDATE InventoriausVienetas SET būsena = ?, būklė = ?, versija = versija + 1 WHERE id = ?",
                "tinkama".equals(cond) ? "LAISVAS" : "SUGADINTAS", condDb, Row.s(it, "id"));
        db.exec("UPDATE GrąžinimoPrašymas SET būsena = 'PRIIMTAS', versija = versija + 1 WHERE id = ?", Row.s(rt, "id"));
        d.insertMovement("GRAZINIMAS", Row.s(it, "id"), u.id(), ts, Row.s(rt, "autorius_id"), null, docId, 1, "Būklė: " + cond);
        for (User f : d.activeUsersWithRole(Domain.FIN)) {
            mail.enqueue("GR-" + Row.s(rt, "id") + "-" + f.id(), Domain.addr(f), "Turto grąžinimas (" + number + ")",
                    "Inventorius " + Row.s(it, "turto_kodas") + " grąžintas. Dokumentas: " + number + ".\nSistemoje: "
                            + props.baseUrl() + "/#/inventorius/" + Row.s(it, "id"));
        }
        audit.ok("PRIIMTA", u, "grazinimas", Row.s(rt, "id"), number + ", " + cond);
        return Maps.of("ret", d.returnView(db.one(Domain.RETURN_SQL + " WHERE g.id = ?", Row.s(rt, "id"))));
    }

    // ================================================================ pagalbinės
    private static String esc(Object v) {
        String s = v == null ? "" : String.valueOf(v);
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static String renderActHtml(Map<String, Object> a) {
        StringBuilder conf = new StringBuilder();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> confirmations = (List<Map<String, Object>>) a.get("confirmations");
        for (Map<String, Object> c : confirmations) {
            conf.append("<tr><td>").append("perdavejas".equals(c.get("party")) ? "Perduodantis" : "Gaunantis").append("</td>")
                    .append("<td>").append(esc(c.get("user_name"))).append("</td>")
                    .append("<td>").append(esc(Util.fmtVilnius(str(c.get("confirmed_at"))))).append("</td></tr>");
        }
        if (confirmations.isEmpty()) conf.append("<tr><td colspan=\"3\">Patvirtinimų dar nėra</td></tr>");
        return "<!DOCTYPE html><html lang=\"lt\"><head><meta charset=\"utf-8\"><title>" + esc(a.get("number")) + "</title>\n"
                + "<style>body{font-family:Arial,sans-serif;max-width:820px;margin:2em auto;color:#111}\n"
                + "table{border-collapse:collapse;width:100%;margin-bottom:1.5em}td,th{border:1px solid #888;padding:6px 8px;text-align:left}\n"
                + "th{width:32%;background:#f2f2f2}h1{font-size:20px}@media print{p.noprint{display:none}}</style></head><body>\n"
                + "<h1>Perdavimo-priėmimo aktas " + esc(a.get("number")) + "</h1>\n"
                + "<p>Būsena: " + esc(a.get("status")) + " · Sukurta: " + esc(Util.fmtVilnius(str(a.get("created_at"))))
                + " (Europe/Vilnius)</p>\n<table>\n"
                + "<tr><th>Inventoriaus kodas</th><td>" + esc(a.get("asset_code")) + "</td></tr>\n"
                + "<tr><th>Pavadinimas</th><td>" + esc(a.get("item_name")) + "</td></tr>\n"
                + "<tr><th>Serijinis numeris</th><td>" + esc(a.get("serial_no")) + "</td></tr>\n"
                + "<tr><th>Perduodantis (atsakingas asmuo)</th><td>" + esc(a.get("issuer_name")) + "</td></tr>\n"
                + "<tr><th>Gaunantis (darbuotojas)</th><td>" + esc(a.get("recipient_name")) + "</td></tr>\n"
                + "<tr><th>Užklausos numeris</th><td>" + esc(a.get("request_number")) + "</td></tr>\n"
                + "</table>\n<h2>Patvirtinimai</h2>\n<table><tr><th>Šalis</th><th>Asmuo</th><th>Laikas</th></tr>" + conf + "</table>\n"
                + "<p class=\"noprint\">Dokumentą galima išsaugoti kaip PDF naudojant naršyklės spausdinimo funkciją (Ctrl+P).</p>\n"
                + "</body></html>";
    }
}
