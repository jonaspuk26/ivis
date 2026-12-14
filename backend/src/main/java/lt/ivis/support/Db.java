package lt.ivis.support;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

/**
 * Plona SQL prieiga per JdbcTemplate. Transakcijas valdo Spring (@Transactional).
 * Visi SQL parametrai – pozicinės „?“ reikšmės.
 */
@Component
public class Db {
    private final JdbcTemplate jdbc;

    public Db(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<Map<String, Object>> all(String sql, Object... args) {
        return jdbc.queryForList(sql, args);
    }

    /** Viena eilutė arba null. */
    public Map<String, Object> one(String sql, Object... args) {
        List<Map<String, Object>> rows = jdbc.queryForList(sql, args);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public long count(String sql, Object... args) {
        Long c = jdbc.queryForObject(sql, Long.class, args);
        return c == null ? 0 : c;
    }

    public int exec(String sql, Object... args) {
        return jdbc.update(sql, args);
    }

    /** Sekantis numeris PREFIX0001 (pvz., UZK-0001). Praleidžia jau užimtus. Lentelės pavadinimas – tik iš kodo. */
    public String nextNumber(String table, String column, String prefix, int width) {
        long i = count("SELECT COUNT(*) FROM " + table) + 1;
        while (true) {
            String num = prefix + String.format("%0" + width + "d", i);
            if (count("SELECT COUNT(*) FROM " + table + " WHERE " + column + " = ?", num) == 0) return num;
            i++;
        }
    }
}
