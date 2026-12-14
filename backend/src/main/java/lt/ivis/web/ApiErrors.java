package lt.ivis.web;

import jakarta.servlet.http.HttpServletRequest;
import lt.ivis.domain.Domain;
import lt.ivis.domain.User;
import lt.ivis.service.AuditService;
import lt.ivis.support.Maps;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.Map;

/**
 * Klaidų formatas kaip Node versijoje: {"error": "…"}.
 * Nesėkmingi keitimo bandymai ir draudimai (403) įrašomi į auditą (PF04) atskirai transakcijai,
 * nes pagrindinė transakcija jau atšaukta.
 */
@RestControllerAdvice
public class ApiErrors {
    private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);
    private final AuditService audit;
    private final TransactionTemplate auditTx;

    public ApiErrors(AuditService audit, PlatformTransactionManager tm) {
        this.audit = audit;
        this.auditTx = new TransactionTemplate(tm);
        this.auditTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<Map<String, Object>> apiError(ApiException e, HttpServletRequest req) {
        String method = req.getMethod();
        boolean auditable = e.getStatus() != 401 && (!"GET".equals(method) || e.getStatus() == 403);
        if (auditable && req.getRequestURI().startsWith("/api/")) {
            User user = (User) req.getAttribute(Domain.REQ_USER);
            String action = method + " " + req.getRequestURI();
            try {
                auditTx.executeWithoutResult(s -> audit.write(action, user, null, null, "ATMESTA", e.getMessage(), null));
            } catch (RuntimeException ignored) {
                // audito klaida neturi slėpti pagrindinės klaidos
            }
        }
        return ResponseEntity.status(e.getStatus()).body(Maps.of("error", e.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> badJson() {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Maps.of("error", "Neteisingas JSON formatas."));
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Map<String, Object>> methodNotAllowed() {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).body(Maps.of("error", "Metodas neleidžiamas."));
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<Map<String, Object>> notFound() {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Maps.of("error", "Nerasta."));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> internal(Exception e) {
        log.error("Vidinė klaida", e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(Maps.of("error", "Įvyko vidinė klaida. Pranešimas įrašytas į žurnalą."));
    }
}
