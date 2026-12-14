package lt.ivis.api;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** El. pašto klaidos: 5 bandymai ir būsena KLAIDA (FR34). Port of Node „el. pašto klaidos“. */
@TestPropertySource(properties = "ivis.mail-fail=true")
class MailFailureTest extends ApiTestBase {

    @Test
    void penkiBandymaiIrPakartojimas() {
        String head = login("vadovas");
        String resp = login("atsakingas");
        String admin = login("admin");
        String recipientId = findId(api("GET", head, "/api/users", null).body().path("items"), "full_name", "Darbuotojas Du");
        String komp = findId(api("GET", resp, "/api/categories", null).body().path("items"), "code", "KOMP");
        api("POST", head, "/api/requests", Map.of("recipient_id", recipientId, "category_id", komp, "reason", "Testas", "submit", "on"));

        for (int i = 0; i < 5; i++) api("POST", admin, "/api/admin/notifications/flush", Map.of("force", true));

        var failed = api("GET", admin, "/api/admin/notifications?status=KLAIDA", null).body().path("items");
        assertThat(failed.size()).isGreaterThanOrEqualTo(1);
        var n = failed.get(0);
        assertThat(n.path("attempts").asInt()).isEqualTo(5);
        assertThat(n.path("last_error").asText()).isNotBlank();

        assertThat(api("POST", admin, "/api/admin/notifications/" + n.path("id").asText() + "/retry", null).status()).isEqualTo(200);
    }
}
