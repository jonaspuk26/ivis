package lt.ivis.support;

import lt.ivis.config.IvisProperties;
import lt.ivis.service.Seeder;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** Testams: išvalo schemą, sukuria ją iš naujo ir įkelia demo duomenis. Veikia tik su *_test duomenų baze. */
@Component
@Profile("test")
public class DbReset {
    private final Flyway flyway;
    private final Seeder seeder;
    private final IvisProperties props;
    private final String url;

    public DbReset(Flyway flyway, Seeder seeder, IvisProperties props, @Value("${spring.datasource.url}") String url) {
        this.flyway = flyway;
        this.seeder = seeder;
        this.props = props;
        this.url = url;
    }

    public synchronized void reset() throws IOException {
        if (!url.contains("_test")) {
            throw new IllegalStateException("Testai gali valyti tik *_test duomenų bazę, gauta: " + url);
        }
        flyway.clean();
        flyway.migrate();
        seeder.run(null);
        Files.deleteIfExists(Path.of(props.outboxFile()));
    }
}
