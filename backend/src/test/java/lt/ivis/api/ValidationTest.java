package lt.ivis.api;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Įvesties validacija ir klaidų formatas (port of Node „įvesties validacija ir klaidų formatas“). */
class ValidationTest extends ApiTestBase {

    @Test
    void itemValidation() {
        String resp = login("atsakingas");
        String komp = findId(api("GET", resp, "/api/categories", null).body().path("items"), "code", "KOMP");

        Resp bad = api("POST", resp, "/api/items", Map.of("category_id", komp, "name", "X", "location", "Y", "count", -3));
        assertThat(bad.status()).isEqualTo(422);
        assertThat(bad.body().path("error").asText()).isNotBlank();

        assertThat(api("POST", resp, "/api/items", Map.of("category_id", komp, "name", "  ", "location", "Y", "count", 1)).status())
                .isEqualTo(422);

        Resp ok = api("POST", resp, "/api/items", Map.of("category_id", komp, "name", "Testinis", "location", "Sandėlis",
                "count", 2, "serials", "SN-A, SN-B"));
        assertThat(ok.status()).isEqualTo(201);
        assertThat(ok.body().path("ids").size()).isEqualTo(2);

        assertThat(api("POST", resp, "/api/items", Map.of("category_id", komp, "name", "Kitas", "location", "Sandėlis",
                "count", 1, "serials", "SN-A")).status()).as("dublikuotas serijinis numeris").isEqualTo(409);
    }

    @Test
    void malformedJsonAndPrices() {
        String resp = login("atsakingas");
        Resp raw = apiRaw("POST", "/api/login", "ne-json");
        assertThat(raw.status()).isEqualTo(400);
        assertThat(raw.body().path("error").asText()).isNotBlank();

        JsonNode sups = api("GET", resp, "/api/suppliers", null).body().path("items");
        String komp = findId(api("GET", resp, "/api/categories", null).body().path("items"), "code", "KOMP");
        Resp sum = api("POST", resp, "/api/purchase-orders", Map.of("supplier_id", sups.get(0).path("id").asText(),
                "lines", List.of(Map.of("category_id", komp, "description", "Monitorius", "qty", 2, "unit_price_eur", "199,999"))));
        assertThat(sum.status()).as("kaina su daugiau nei 2 skaitmenimis po kablelio atmetama").isEqualTo(422);
    }
}
