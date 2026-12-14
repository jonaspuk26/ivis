package lt.ivis.api;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.config.IvisProperties;
import lt.ivis.domain.Domain;
import lt.ivis.domain.Sessions;
import lt.ivis.domain.User;
import lt.ivis.service.AuditService;
import lt.ivis.support.Db;
import lt.ivis.support.Maps;
import lt.ivis.support.Passwords;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Map;

/** Prisijungimas, atsijungimas, „kas aš esu“, būsenos patikra. */
@RestController
@Transactional
public class AuthController {
    private final Domain domain;
    private final Db db;
    private final AuditService audit;
    private final Passwords passwords;
    private final Sessions sessions;
    private final IvisProperties props;

    public AuthController(Domain domain, Db db, AuditService audit, Passwords passwords, Sessions sessions, IvisProperties props) {
        this.domain = domain;
        this.db = db;
        this.audit = audit;
        this.passwords = passwords;
        this.sessions = sessions;
        this.props = props;
    }

    static Map<String, Object> pubUser(User u) {
        return Maps.of("id", u.id(), "username", u.username(), "full_name", u.fullName(), "email", u.email(),
                "role", u.role(), "department_id", u.departmentId(), "department_name", u.departmentName(),
                "active", u.active());
    }

    @PostMapping("/api/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody(required = false) Map<String, Object> body) {
        Map<String, Object> b = body == null ? Map.of() : body;
        String username = Util.reqStr(b, "username", "Prisijungimo vardas", 64);
        String password = b.get("password") instanceof String s ? s : "";
        User row = domain.userByUsername(username);
        long now = System.currentTimeMillis();
        if (row != null && row.lockedUntil() != null && Instant.parse(row.lockedUntil()).toEpochMilli() > now) {
            audit.write("PRISIJUNGIMAS", row, "vartotojas", row.id(), "UZBLOKUOTA", null, username);
            return ResponseEntity.status(HttpStatus.LOCKED)
                    .body(Maps.of("error", "Paskyra laikinai užblokuota dėl nesėkmingų bandymų. Bandykite vėliau."));
        }
        if (row == null || !row.active() || !passwords.matches(password, row.passwordHash())) {
            if (row != null) {
                long fails = row.failedLogins() + 1;
                String lock = fails >= props.maxFailedLogins() ? Util.isoOf(Instant.ofEpochMilli(now + props.lockMs())) : null;
                db.exec("UPDATE Paskyra SET neteisingi_bandymai = ?, užrakinta_iki = ? WHERE id = ?",
                        lock != null ? 0 : fails, lock, row.paskyraId());
            }
            audit.write("PRISIJUNGIMAS", row, "vartotojas", row == null ? null : row.id(), "NESEKME", null, username);
            // Grąžinama kaip atsakymas (ne klaida), kad skaitikliai išliktų (transakcija nebus atšaukta).
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Maps.of("error", "Neteisingas prisijungimo vardas arba slaptažodis."));
        }
        db.exec("UPDATE Paskyra SET neteisingi_bandymai = 0, užrakinta_iki = NULL WHERE id = ?", row.paskyraId());
        String token = sessions.open(row.id());
        audit.ok("PRISIJUNGIMAS", row, "vartotojas", row.id(), null);
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, Domain.COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Strict")
                .body(Maps.of("user", pubUser(row)));
    }

    @PostMapping("/api/logout")
    public ResponseEntity<Map<String, Object>> logout(HttpServletRequest req) {
        User user = domain.currentUser(req);
        sessions.close(Domain.tokenOf(req));
        audit.ok("ODJUNGIMAS", user, "vartotojas", user.id(), null);
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, Domain.COOKIE + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
                .body(Maps.of("ok", true));
    }

    @GetMapping("/api/me")
    public Map<String, Object> me(HttpServletRequest req) {
        User user = domain.currentUser(req);
        return Maps.of("user", pubUser(user),
                "responsible", Domain.RESP.equals(user.role()) && domain.isResponsible(user.id()));
    }

    @GetMapping("/api/_health")
    public Map<String, Object> health() {
        return Maps.of("ok", true);
    }
}
