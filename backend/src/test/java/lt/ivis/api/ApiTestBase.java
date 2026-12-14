package lt.ivis.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import lt.ivis.support.DbReset;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.mock.web.MockHttpServletResponse;

import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

/**
 * Bazinė klasė API testams (MockMvc + tikra MySQL ivis_test duomenų bazė).
 * Prieš kiekvieną testą schema išvaloma ir įkeliami demo duomenys, todėl testai nepriklauso vienas nuo kito.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class ApiTestBase {
    protected static final String COOKIE = "ivis_sid";
    protected static final String PASSWORD = "demo1234";

    @Autowired
    protected MockMvc mvc;
    @Autowired
    protected ObjectMapper json;
    @Autowired
    private DbReset dbReset;

    @BeforeEach
    void resetDatabase() throws Exception {
        dbReset.reset();
    }

    /** Atsakymas: statusas, tekstas, JSON (jei tai JSON) ir HTTP atsakymas. */
    protected record Resp(int status, String raw, JsonNode body, MockHttpServletResponse res) {
    }

    /** Siunčia užklausą. token – sesijos reikšmė (arba null), body – JSON objektas (arba null). */
    protected Resp api(String method, String token, String url, Object body) {
        MockHttpServletRequestBuilder b = request(HttpMethod.valueOf(method), url);
        if (token != null) b.cookie(new Cookie(COOKIE, token));
        if (body != null) {
            try {
                b.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }
        return send(b);
    }

    /** Siunčia neteisingą (ne JSON) turinį. */
    protected Resp apiRaw(String method, String url, String raw) {
        return send(request(HttpMethod.valueOf(method), url).contentType(MediaType.APPLICATION_JSON).content(raw));
    }

    private Resp send(MockHttpServletRequestBuilder b) {
        try {
            MvcResult result = mvc.perform(b).andReturn();
            MockHttpServletResponse res = result.getResponse();
            String raw = res.getContentAsString(StandardCharsets.UTF_8);
            JsonNode body = raw.startsWith("{") || raw.startsWith("[") ? json.readTree(raw) : null;
            return new Resp(res.getStatus(), raw, body, res);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Prisijungia ir grąžina sesijos reikšmę. Tikrina, kad prisijungimas pavyko. */
    protected String login(String username) {
        return login(username, PASSWORD);
    }

    protected String login(String username, String password) {
        Resp r = api("POST", null, "/api/login", Map.of("username", username, "password", password));
        if (r.status() != 200) throw new AssertionError("Prisijungimas nepavyko: " + username + " " + r.status());
        Cookie c = r.res().getCookie(COOKIE);
        return c.getValue();
    }

    /** Pirmo elemento, kurio laukas lygus reikšmei, id. */
    protected static String findId(JsonNode items, String field, String value) {
        for (JsonNode n : items) {
            if (value.equals(n.path(field).asText())) return n.path("id").asText();
        }
        throw new AssertionError("Nerasta: " + field + "=" + value);
    }
}
