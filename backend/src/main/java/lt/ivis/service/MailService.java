package lt.ivis.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import lt.ivis.config.IvisProperties;
import lt.ivis.config.RequestLock;
import lt.ivis.support.Db;
import lt.ivis.support.Util;
import lt.ivis.web.ApiException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** El. pašto eilė (FR34). Laiškai – lentelė Pranešimas, bandymai – SiuntimoBandymas. */
@Service
public class MailService {
    private final Db db;
    private final AuditService audit;
    private final IvisProperties props;
    private final RequestLock lock;
    private final TransactionTemplate tx;
    private final ObjectMapper json = new ObjectMapper();

    public MailService(Db db, AuditService audit, IvisProperties props, RequestLock lock, TransactionTemplate tx) {
        this.db = db;
        this.audit = audit;
        this.props = props;
        this.lock = lock;
        this.tx = tx;
    }

    /** Įdeda laišką į eilę. Tas pats raktas dar kartą neįrašomas (idempotencija). */
    public void enqueue(String key, String recipient, String subject, String body) {
        if (recipient == null || recipient.isEmpty()) return;
        String ts = Util.nowIso();
        db.exec("INSERT IGNORE INTO Pranešimas (id, raktas, gavėjo_el_paštas, tema, tekstas, būsena, bandymų_skaičius, sukurtas, kitas_bandymas) "
                + "VALUES (?, ?, ?, ?, ?, 'LAUKIA', 0, ?, ?)", Util.uuid(), key, recipient, subject, body, ts, ts);
    }

    /** „Siuntimas“: laiškas įrašomas į outbox failą (prototipui vietoj SMTP). */
    void deliver(String to, String subject, String body) throws IOException {
        if (props.mailFail()) throw new IOException("El. pašto serveris nepasiekiamas (IVIS_MAIL_FAIL=1)");
        Path file = Path.of(props.outboxFile());
        if (file.getParent() != null) Files.createDirectories(file.getParent());
        Map<String, Object> line = new LinkedHashMap<>();
        line.put("ts", Util.nowIso());
        line.put("to", to);
        line.put("subject", subject);
        line.put("body", body);
        Files.writeString(file, json.writeValueAsString(line) + "\n", StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.APPEND);
    }

    public boolean hasDueMail() {
        return db.count("SELECT COUNT(*) FROM Pranešimas WHERE būsena = 'LAUKIA' AND (kitas_bandymas IS NULL OR kitas_bandymas <= ?)",
                Util.nowIso()) > 0;
    }

    /** Siuntimo eilės apdorojimas: bandymai su atidėjimu, po MAX nesėkmių – KLAIDA. Kviečiama transakcijoje. */
    public Map<String, Object> processOutbox(boolean force) {
        long now = System.currentTimeMillis();
        List<Map<String, Object>> due = db.all(
                "SELECT id, gavėjo_el_paštas AS recipient, tema AS subject, tekstas AS body, bandymų_skaičius AS attempts "
                        + "FROM Pranešimas WHERE būsena = 'LAUKIA' AND (? = 1 OR kitas_bandymas IS NULL OR kitas_bandymas <= ?)",
                force ? 1 : 0, Util.nowIso());
        int sent = 0;
        int failed = 0;
        for (Map<String, Object> n : due) {
            String id = String.valueOf(n.get("id"));
            long nr = ((Number) db.one("SELECT COALESCE(MAX(bandymo_nr), 0) + 1 AS nr FROM SiuntimoBandymas WHERE pranešimas_id = ?", id).get("nr")).longValue();
            int attempts = ((Number) n.get("attempts")).intValue() + 1;
            try {
                deliver((String) n.get("recipient"), (String) n.get("subject"), (String) n.get("body"));
                db.exec("INSERT INTO SiuntimoBandymas (pranešimas_id, bandymo_nr, laikas, rezultatas, klaidos_tekstas) VALUES (?, ?, ?, 'OK', NULL)",
                        id, nr, Util.nowIso());
                db.exec("UPDATE Pranešimas SET būsena = 'ISSIUSTA', bandymų_skaičius = ?, kitas_bandymas = NULL WHERE id = ?", attempts, id);
                sent++;
            } catch (IOException e) {
                db.exec("INSERT INTO SiuntimoBandymas (pranešimas_id, bandymo_nr, laikas, rezultatas, klaidos_tekstas) VALUES (?, ?, ?, 'KLAIDA', ?)",
                        id, nr, Util.nowIso(), e.getMessage());
                failed++;
                if (attempts >= props.maxMailAttempts()) {
                    db.exec("UPDATE Pranešimas SET būsena = 'KLAIDA', bandymų_skaičius = ?, kitas_bandymas = NULL WHERE id = ?", attempts, id);
                    audit.write("PRANESIMAS", null, "pranesimas", id, "KLAIDA",
                            "Nepavyko išsiųsti po " + attempts + " bandymų", "sistema");
                } else {
                    db.exec("UPDATE Pranešimas SET bandymų_skaičius = ?, kitas_bandymas = ? WHERE id = ?",
                            attempts, Util.isoOf(Instant.ofEpochMilli(now + 5000L * attempts)), id);
                }
            }
        }
        return Map.of("issiusta", sent, "nepavyko", failed);
    }

    /** Fono darbininkas: kas 3 s. Naudoja tą patį užraktą kaip API, todėl neveikia lygiagrečiai su keitimais. */
    @Scheduled(fixedDelayString = "3000")
    public void tick() {
        if (!props.workerEnabled()) return;
        lock.lock();
        try {
            if (hasDueMail()) tx.executeWithoutResult(s -> processOutbox(false));
        } catch (ApiException e) {
            // nepasiturėtų nutikti – žurnalas
            System.err.println("Pranešimų siuntėjas: " + e.getMessage());
        } catch (RuntimeException e) {
            e.printStackTrace();
        } finally {
            lock.unlock();
        }
    }
}
