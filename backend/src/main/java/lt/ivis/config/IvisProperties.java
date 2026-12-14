package lt.ivis.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/** IVIS nustatymai (application.yml, prefiksas „ivis“). Numatytosios reikšmės atitinka Node versiją. */
@ConfigurationProperties(prefix = "ivis")
public record IvisProperties(
        @DefaultValue("http://127.0.0.1:8000") String baseUrl,
        @DefaultValue("false") boolean mailFail,
        @DefaultValue("true") boolean workerEnabled,
        @DefaultValue("data/el-pasto-outbox.jsonl") String outboxFile,
        @DefaultValue("900000") long sessionIdleMs,
        @DefaultValue("10") int maxFailedLogins,
        @DefaultValue("900000") long lockMs,
        @DefaultValue("5") int maxMailAttempts,
        @DefaultValue("200000") int pbkdf2Iterations
) {
}
