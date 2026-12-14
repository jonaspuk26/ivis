package lt.ivis.support;

import java.util.Map;

/** Pagalbiniai metodai SQL eilutėms (Map<String,Object>) – tipų konvertavimas. */
public final class Row {
    private Row() {
    }

    public static String s(Map<String, Object> r, String key) {
        Object v = r.get(key);
        return v == null ? null : v.toString();
    }

    public static long l(Map<String, Object> r, String key) {
        Object v = r.get(key);
        if (v == null) return 0L;
        if (v instanceof Boolean bool) return bool ? 1L : 0L;   // TINYINT(1) grąžinamas kaip Boolean
        return ((Number) v).longValue();
    }

    public static boolean b(Map<String, Object> r, String key) {
        Object v = r.get(key);
        if (v == null) return false;
        if (v instanceof Boolean bool) return bool;
        return ((Number) v).intValue() != 0;
    }
}
