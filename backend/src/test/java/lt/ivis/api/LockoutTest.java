package lt.ivis.api;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Prisijungimo blokavimas (NS06). Port of Node „prisijungimo blokavimas po 10 nesėkmių ir atrakinimas“. */
class LockoutTest extends ApiTestBase {

    @Test
    void blokavimasPo10NesekmiuIrAtrakinimas() {
        for (int i = 0; i < 10; i++) {
            assertThat(api("POST", null, "/api/login", Map.of("username", "direktorius", "password", "klaida" + i)).status()).isEqualTo(401);
        }
        assertThat(api("POST", null, "/api/login", Map.of("username", "direktorius", "password", PASSWORD)).status())
                .as("paskyra turi būti laikinai užrakinta").isEqualTo(423);

        String admin = login("admin");
        String dirId = findId(api("GET", admin, "/api/admin/users", null).body().path("items"), "username", "direktorius");
        assertThat(api("PUT", admin, "/api/admin/users/" + dirId, Map.of("unlock", true)).status()).isEqualTo(200);
        assertThat(api("POST", null, "/api/login", Map.of("username", "direktorius", "password", PASSWORD)).status()).isEqualTo(200);
    }
}
