package lt.ivis.api;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Prisijungimas, sesija ir rolių teisės (port of Node „prisijungimas, sesija ir teisės“). */
class AuthAndRolesTest extends ApiTestBase {

    @Test
    void prisijungimasSesijaIrTeises() {
        assertThat(api("POST", null, "/api/login", Map.of("username", "admin", "password", "neteisingas")).status()).isEqualTo(401);
        assertThat(api("GET", null, "/api/me", null).status()).isEqualTo(401);

        String emp1 = login("darbuotojas1");
        assertThat(api("GET", emp1, "/api/admin/users", null).status()).as("darbuotojas negali valdyti vartotojų").isEqualTo(403);
        assertThat(api("GET", emp1, "/api/requests", null).status()).as("darbuotojas negali matyti užklausų").isEqualTo(403);
        assertThat(api("GET", emp1, "/api/me", null).body().path("user").path("role").asText()).isEqualTo("darbuotojas");

        String admin = login("admin");
        assertThat(api("GET", admin, "/api/items", null).status()).as("administratorius neturi prieigos prie inventoriaus").isEqualTo(403);
        assertThat(api("GET", admin, "/api/admin/users", null).status()).isEqualTo(200);
    }

    @Test
    void atsijungimasUzbaigiaSesija() {
        String emp1 = login("darbuotojas1");
        assertThat(api("POST", emp1, "/api/logout", null).status()).isEqualTo(200);
        assertThat(api("GET", emp1, "/api/me", null).status()).as("po atsijungimo sesija nebegalioja").isEqualTo(401);
    }
}
