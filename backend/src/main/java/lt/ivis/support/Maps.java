package lt.ivis.support;

import java.util.LinkedHashMap;
import java.util.Map;

/** Sukuria Map su išlaikyta tvarka ir leidžia null reikšmes (Map.of jų neleidžia). */
public final class Maps {
    private Maps() {
    }

    public static Map<String, Object> of(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(String.valueOf(kv[i]), kv[i + 1]);
        return m;
    }

    /** Kopija be vidinio „seq“ stulpelio (klientui jis nereikalingas). */
    public static Map<String, Object> plain(Map<String, Object> r) {
        Map<String, Object> m = new LinkedHashMap<>(r);
        m.remove("seq");
        return m;
    }
}
