package lt.ivis.service;

import lt.ivis.domain.User;
import lt.ivis.support.Db;
import lt.ivis.support.Util;
import org.springframework.stereotype.Service;

/** Auditas (PF04). Rašoma tos pačios transakcijos viduje, nebent kviečiama iš REQUIRES_NEW konteksto. */
@Service
public class AuditService {
    private final Db db;

    public AuditService(Db db) {
        this.db = db;
    }

    public void write(String action, User user, String type, Object id, String result, String details, String username) {
        String label = user == null ? username : null;
        String text = java.util.stream.Stream.of(label == null ? null : "(" + label + ")", details)
                .filter(s -> s != null && !s.isEmpty())
                .reduce((a, b) -> a + " " + b)
                .orElse(null);
        db.exec("INSERT INTO AuditoĮrašas (id, paskyra_id, laikas, veiksmas, objekto_tipas, objekto_id, rezultatas, detalės) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                Util.uuid(), user == null ? null : user.paskyraId(), Util.nowIso(), action,
                type == null ? "—" : type, id == null ? null : String.valueOf(id), result == null ? "OK" : result, text);
    }

    public void ok(String action, User user, String type, Object id, String details) {
        write(action, user, type, id, "OK", details, null);
    }
}
