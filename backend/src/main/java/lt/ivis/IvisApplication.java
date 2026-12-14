package lt.ivis;

import lt.ivis.config.IvisProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(IvisProperties.class)
public class IvisApplication {
    public static void main(String[] args) {
        SpringApplication.run(IvisApplication.class, args);
    }
}
