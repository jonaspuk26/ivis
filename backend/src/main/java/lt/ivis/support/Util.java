package lt.ivis.support;

import lt.ivis.web.ApiException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/** Laikas (Europe/Vilnius, ISO UTC tekstas), pinigai (centais), įvesties tikrinimas, sha256. */
public final class Util {
    public static final ZoneId VILNIUS = ZoneId.of("Europe/Vilnius");
    private static final DateTimeFormatter ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss'Z'").withZone(ZoneOffset.UTC);
    private static final DateTimeFormatter LT_MINUTES = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(VILNIUS);
    private static final Pattern EUR = Pattern.compile("^\\d+(\\.\\d{1,2})?$");

    private Util() {
    }

    // ---------------------------------------------------------------- laikas
    /** 2026-12-13T10:00:00Z */
    public static String isoOf(Instant instant) {
        return ISO.format(instant);
    }

    public static String nowIso() {
        return isoOf(Instant.now());
    }

    public static String vilniusToday() {
        return LocalDate.now(VILNIUS).toString();
    }

    /** Vilniaus vidurnaktis nurodytą dieną (YYYY-MM-DD). */
    public static Instant localMidnight(String date) {
        return LocalDate.parse(date).atStartOfDay(VILNIUS).toInstant();
    }

    public static String addDays(String date, int n) {
        return LocalDate.parse(date).plusDays(n).toString();
    }

    /** Rodoma Europe/Vilnius laiku: YYYY-MM-DD HH:mm */
    public static String fmtVilnius(String iso) {
        if (iso == null || iso.isEmpty()) return "";
        return LT_MINUTES.format(Instant.parse(iso));
    }

    // ---------------------------------------------------------------- pinigai
    public static String eurPlain(Long cents) {
        if (cents == null) return "";
        return BigDecimal.valueOf(cents, 2).toPlainString().replace('.', ',');
    }

    /** „800,00“ → 80000 centų (NV03: tiksli aritmetika). */
    public static long eurToCents(Object v, String label) {
        if (v == null || "".equals(v)) throw ApiException.fail(422, "Laukas „" + label + "“ privalomas.");
        String s = String.valueOf(v).trim().replace(',', '.');
        if (!EUR.matcher(s).matches()) {
            throw ApiException.fail(422, "Laukas „" + label + "“ – skaičius su ne daugiau kaip 2 skaitmenimis po kablelio (pvz., 800,00).");
        }
        return new BigDecimal(s).movePointRight(2).setScale(0, RoundingMode.HALF_UP).longValueExact();
    }

    // ---------------------------------------------------------------- įvesties tikrinimas
    public static boolean flag(Object v, boolean def) {
        if (v == null) return def;
        if (v instanceof Boolean b) return b;
        if (v instanceof Number n) return n.doubleValue() != 0;
        String s = String.valueOf(v);
        return !(s.equals("0") || s.equals("false") || s.isEmpty());
    }

    public static String reqStr(Map<String, Object> d, String key, String label, int max, boolean required) {
        Object v = d.get(key);
        if (v == null || (v instanceof String s && s.isBlank())) {
            if (required) throw ApiException.fail(422, "Laukas „" + label + "“ privalomas.");
            return null;
        }
        String s = String.valueOf(v).trim();
        if (s.length() > max) throw ApiException.fail(422, "Laukas „" + label + "“ per ilgas (daugiausiai " + max + " simb.).");
        return s;
    }

    public static String reqStr(Map<String, Object> d, String key, String label, int max) {
        return reqStr(d, key, label, max, true);
    }

    /** Identifikatorius (UUID) – privalomas laukas. */
    public static String idOf(Object v, String label) {
        if (v == null || String.valueOf(v).isBlank()) throw ApiException.fail(422, "Laukas „" + label + "“ privalomas.");
        return String.valueOf(v).trim();
    }

    public static int toInt(Object v, String label) {
        if (v == null || "".equals(v)) throw ApiException.fail(422, "Laukas „" + label + "“ privalomas.");
        try {
            return new BigDecimal(String.valueOf(v).trim()).intValueExact();
        } catch (RuntimeException e) {
            throw ApiException.fail(422, "Laukas „" + label + "“ turi būti sveikasis skaičius.");
        }
    }

    public static int reqInt(Object v, String label, int min, int max) {
        int n = toInt(v, label);
        if (n < min) throw ApiException.fail(422, "Laukas „" + label + "“ turi būti ne mažesnis nei " + min + ".");
        if (n > max) throw ApiException.fail(422, "Laukas „" + label + "“ turi būti ne didesnis nei " + max + ".");
        return n;
    }

    public static String reqDate(Map<String, Object> d, String key, String label, boolean required) {
        Object v = d.get(key);
        if (v == null || "".equals(v)) {
            if (required) throw ApiException.fail(422, "Laukas „" + label + "“ privalomas.");
            return null;
        }
        return parseDate(String.valueOf(v), label);
    }

    public static String reqDate(Map<String, Object> d, String key, String label) {
        return reqDate(d, key, label, true);
    }

    public static String parseDate(String v, String label) {
        try {
            if (!v.matches("\\d{4}-\\d{2}-\\d{2}")) throw new DateTimeParseException("format", v, 0);
            return LocalDate.parse(v).toString();
        } catch (DateTimeParseException e) {
            throw ApiException.fail(422, "Laukas „" + label + "“ turi būti formatu YYYY-MM-DD.");
        }
    }

    /** Serijiniai numeriai: tekstas (skiriamas kableliais, eilutėmis, kabliataškiais) arba sąrašas. */
    public static List<String> parseSerials(Object raw, int count) {
        if (raw == null || "".equals(raw) || (raw instanceof List<?> l && l.isEmpty())) return null;
        List<String> items = new ArrayList<>();
        if (raw instanceof String s) {
            items.addAll(Arrays.asList(s.split("[\\n,;]+")));
        } else if (raw instanceof List<?> l) {
            for (Object o : l) items.add(String.valueOf(o));
        } else {
            throw ApiException.fail(422, "Serijiniai numeriai turi būti tekstas arba sąrašas.");
        }
        List<String> cleaned = new ArrayList<>();
        for (String it : items) {
            String t = it.trim();
            if (!t.isEmpty()) cleaned.add(t);
        }
        if (cleaned.size() > count) {
            throw ApiException.fail(422, "Serijinių numerių (" + cleaned.size() + ") daugiau nei vienetų (" + count + ").");
        }
        if (new LinkedHashSet<>(cleaned).size() != cleaned.size()) throw ApiException.fail(422, "Serijiniai numeriai kartojasi.");
        return cleaned.isEmpty() ? null : cleaned;
    }

    // ---------------------------------------------------------------- kita
    public static String uuid() {
        return UUID.randomUUID().toString();
    }

    public static String sha256Hex(String text) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Palyginimas, kaip JS cmp(): tekstas be lokalės. */
    public static int cmp(Object a, Object b) {
        String x = a == null ? "" : a.toString();
        String y = b == null ? "" : b.toString();
        return x.compareTo(y);
    }
}
