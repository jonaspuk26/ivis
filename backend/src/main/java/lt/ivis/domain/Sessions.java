package lt.ivis.domain;

import lt.ivis.config.IvisProperties;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Sesijos serverio atmintyje (NS06): 15 min. neveiklumo riba. Perkrovus serverį – prisijungti iš naujo. */
@Component
public class Sessions {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Map<String, Session> store = new ConcurrentHashMap<>();
    private final long idleMs;

    public Sessions(IvisProperties props) {
        this.idleMs = props.sessionIdleMs();
    }

    static final class Session {
        final String uid;
        long last;

        Session(String uid) {
            this.uid = uid;
            this.last = System.currentTimeMillis();
        }
    }

    public String open(String userId) {
        byte[] raw = new byte[24];
        RANDOM.nextBytes(raw);
        String token = HexFormat.of().formatHex(raw);
        store.put(token, new Session(userId));
        return token;
    }

    public void close(String token) {
        if (token != null) store.remove(token);
    }

    public void dropFor(String userId) {
        for (Iterator<Map.Entry<String, Session>> it = store.entrySet().iterator(); it.hasNext(); ) {
            if (it.next().getValue().uid.equals(userId)) it.remove();
        }
    }

    /** Vartotojo id pagal žetoną. 401, jei sesijos nėra arba ji pasibaigė (neveiklumas). */
    public String lookup(String token) {
        Session s = token == null ? null : store.get(token);
        if (s == null) throw lt.ivis.web.ApiException.fail(401, "Prisijunkite, kad galėtumėte naudoti sistemą.");
        if (System.currentTimeMillis() - s.last > idleMs) {
            store.remove(token);
            throw lt.ivis.web.ApiException.fail(401, "Sesija baigėsi dėl neveiklumo. Prisijunkite iš naujo.");
        }
        s.last = System.currentTimeMillis();
        return s.uid;
    }
}
