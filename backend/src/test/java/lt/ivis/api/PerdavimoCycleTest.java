package lt.ivis.api;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Pilnas perdavimo ir grąžinimo ciklas (U1, U3, U4, U5, U8). Port of Node „pilnas perdavimo ir grąžinimo ciklas“. */
class PerdavimoCycleTest extends ApiTestBase {

    @Test
    void pilnasPerdavimoIrGrazinimoCiklas() throws Exception {
        String head = login("vadovas");
        String resp = login("atsakingas");
        String emp1 = login("darbuotojas1");
        String emp2 = login("darbuotojas2");
        String fin = login("finansai");
        String admin = login("admin");

        String recipientId = findId(api("GET", head, "/api/users", null).body().path("items"), "full_name", "Darbuotojas Du");
        String kompId = findId(api("GET", resp, "/api/categories", null).body().path("items"), "code", "KOMP");

        // U1: vadovas sukuria ir pateikia dvi užklausas
        Resp1 rq = submitRequest(head, recipientId, kompId, "Naujas darbo įrankis");
        Resp1 rq2 = submitRequest(head, recipientId, kompId, "Antras poreikis");

        // U8: atsakingas asmuo patvirtina
        assertThat(api("POST", resp, "/api/requests/" + rq.id() + "/approve", null).status()).isEqualTo(200);
        assertThat(api("POST", resp, "/api/requests/" + rq2.id() + "/approve", null).status()).isEqualTo(200);

        // U3: perdavimo aktas su laisvu vienetu
        JsonNode free = api("GET", resp, "/api/items?status=LAISVAS&category_id=" + kompId, null).body().path("items");
        assertThat(free.size()).as("demo duomenyse turi būti laisvų nešiojamųjų").isGreaterThanOrEqualTo(2);
        String itemId = free.get(0).path("id").asText();
        String assetCode = free.get(0).path("asset_code").asText();
        Resp act = api("POST", resp, "/api/requests/" + rq.id() + "/acts", Map.of("item_id", itemId));
        assertThat(act.status()).isEqualTo(201);
        String actId = act.body().path("id").asText();

        // ND03: tas pats vienetas negali būti rezervuotas dar kartą
        assertThat(api("POST", resp, "/api/requests/" + rq2.id() + "/acts", Map.of("item_id", itemId)).status()).isEqualTo(409);

        // Akto pateikimas ir patvirtinimai
        assertThat(api("POST", resp, "/api/acts/" + actId + "/send", null).status()).isEqualTo(200);
        assertThat(api("POST", emp2, "/api/acts/" + actId + "/confirm", null).body().path("completed").asBoolean()).isFalse();
        // NJ04: pakartotinis patvirtinimas nesukuria antro įrašo
        api("POST", emp2, "/api/acts/" + actId + "/confirm", null);
        JsonNode detail = api("GET", resp, "/api/acts/" + actId, null).body().path("act");
        assertThat(detail.path("confirmations").size()).isEqualTo(1);
        assertThat(detail.path("status").asText()).isEqualTo("LAUKIA_PATVIRTINIMO");

        assertThat(api("POST", resp, "/api/acts/" + actId + "/confirm", null).body().path("completed").asBoolean()).isTrue();

        JsonNode after = api("GET", head, "/api/items/" + itemId, null).body().path("item");
        assertThat(after.path("status").asText()).isEqualTo("NAUDOJAMAS");
        assertThat(after.path("holder_name").asText()).isEqualTo("Darbuotojas Du");
        assertThat(api("GET", resp, "/api/requests/" + rq.id(), null).body().path("request").path("status").asText()).isEqualTo("IVYKDYTA");

        // Darbuotojas mato tik savo inventorių
        JsonNode emp1Items = api("GET", emp1, "/api/items", null).body().path("items");
        for (JsonNode it : emp1Items) assertThat(it.path("asset_code").asText()).isNotEqualTo(assetCode);
        assertThat(api("GET", emp2, "/api/items/" + itemId, null).status()).isEqualTo(200);
        assertThat(api("GET", emp1, "/api/items/" + itemId, null).status()).isEqualTo(404);

        // Spausdinimo forma
        Resp printed = api("GET", emp2, "/api/acts/" + actId + "/print", null);
        assertThat(printed.status()).isEqualTo(200);
        assertThat(printed.raw()).contains("Perdavimo-priėmimo aktas");

        // U5: grąžinimas
        Resp ret = api("POST", emp2, "/api/items/" + itemId + "/returns", Map.of("reason", "Nebereikia", "desired_date", "2027-01-15"));
        assertThat(ret.status()).isEqualTo(201);
        assertThat(api("POST", emp2, "/api/items/" + itemId + "/returns", Map.of("reason", "Dar kartą")).status()).isEqualTo(409);
        assertThat(api("POST", resp, "/api/returns/" + ret.body().path("id").asText() + "/receive", Map.of("condition", "tinkama")).status())
                .isEqualTo(200);
        assertThat(api("GET", resp, "/api/items/" + itemId, null).body().path("item").path("status").asText()).isEqualTo("LAISVAS");
        // Vadovas nemato vieneto, kai jo nėra jo padalinio naudotojo
        assertThat(api("GET", head, "/api/items/" + itemId, null).status()).isEqualTo(404);

        // U6: finansų skyrius gauna pranešimus; siuntimas į išvestį
        JsonNode flush = api("POST", admin, "/api/admin/notifications/flush", Map.of("force", true)).body();
        assertThat(flush.path("issiusta").asInt()).as("išsiųsta").isGreaterThanOrEqualTo(3);
        String outbox = Files.readString(Path.of("target/test-outbox.jsonl"), StandardCharsets.UTF_8);
        assertThat(outbox).contains("Turto naudotojo pasikeitimas").contains("Turto grąžinimas");

        // Ataskaita: priskirtas turtas dabar – tik demo vienetas INV-00005
        Resp csv = api("GET", fin, "/api/reports/assigned?format=csv", null);
        assertThat(csv.res().getContentType()).contains("text/csv");
        assertThat(csv.res().getHeader("Content-Disposition")).contains("attachment");
        assertThat(csv.raw()).contains("INV-00005").doesNotContain(assetCode);

        // Auditas įrašo sėkmingus veiksmus
        assertThat(api("GET", admin, "/api/admin/audit?q=UZBAIGTA", null).body().path("items").size()).isGreaterThanOrEqualTo(1);
    }

    private record Resp1(String id) {
    }

    private Resp1 submitRequest(String head, String recipientId, String categoryId, String reason) {
        Resp r = api("POST", head, "/api/requests", Map.of("recipient_id", recipientId, "category_id", categoryId,
                "reason", reason, "priority", "itprastas", "submit", "on"));
        assertThat(r.status()).isEqualTo(201);
        return new Resp1(r.body().path("id").asText());
    }
}
