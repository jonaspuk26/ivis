package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.config.IvisProperties;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.service.AuditService;
import lt.ivis.service.MailService;
import lt.ivis.support.Db;
import lt.ivis.support.Maps;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Bendra kontrolerių pagalba: sesijos vartotojas, atsakymai, įvesties tikrinimas. */
public abstract class Base {
    protected final Domain d;
    protected final Db db;
    protected final AuditService audit;
    protected final MailService mail;
    protected final IvisProperties props;

    protected Base(Domain d) {
        this.d = d;
        this.db = d.db();
        this.audit = d.audit();
        this.mail = d.mail();
        this.props = d.props();
    }

    protected User user(HttpServletRequest req) {
        return d.currentUser(req);
    }

    protected static Map<String, Object> body(Map<String, Object> b) {
        return b == null ? new HashMap<>() : b;
    }

    protected static boolean has(Map<String, Object> b, String key) {
        return b.containsKey(key);
    }

    protected static ResponseEntity<Map<String, Object>> created(Map<String, Object> m) {
        return ResponseEntity.status(HttpStatus.CREATED).body(m);
    }

    protected static Map<String, Object> ok() {
        return Maps.of("ok", true);
    }

    public static String checkRole(Object v) {
        if (v == null || !Domain.ALL_ROLES.contains(String.valueOf(v))) throw ApiException.fail(422, "Pasirinkite tinkamą rolę.");
        return String.valueOf(v);
    }

    public static String checkPriority(Object v) {
        if (v == null || !Domain.PRIORITIES.contains(String.valueOf(v))) throw ApiException.fail(422, "Pasirinkite tinkamą prioritetą.");
        return String.valueOf(v);
    }

    /** Sąrašas, kurio elementai – žodynai (JSON masyvas). */
    @SuppressWarnings("unchecked")
    protected static List<Map<String, Object>> rows(Object raw) {
        return (List<Map<String, Object>>) raw;
    }

    protected static String str(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    protected static boolean truthy(Object v) {
        return Util.flag(v, false);
    }
}
