package lt.ivis.support;

import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** CSV eksportas: UTF-8 su BOM, „;“ skirtukas, CRLF eilučių skyrikliai (Excel suderinamumas). */
public final class Csv {
    private Csv() {
    }

    /** columns: [raktas, antraštė] poros. */
    public static ResponseEntity<byte[]> reply(List<Map<String, Object>> rows, String[][] columns, String filename) {
        List<String> lines = new ArrayList<>();
        StringBuilder head = new StringBuilder();
        for (int i = 0; i < columns.length; i++) {
            if (i > 0) head.append(';');
            head.append(cell(columns[i][1]));
        }
        lines.add(head.toString());
        for (Map<String, Object> r : rows) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < columns.length; i++) {
                if (i > 0) sb.append(';');
                Object v = r.get(columns[i][0]);
                sb.append(cell(v == null ? "" : String.valueOf(v)));
            }
            lines.add(sb.toString());
        }
        String text = "﻿" + String.join("\r\n", lines) + "\r\n";
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .body(text.getBytes(StandardCharsets.UTF_8));
    }

    private static String cell(String s) {
        return s.matches("(?s).*[\";\\r\\n].*") ? "\"" + s.replace("\"", "\"\"") + "\"" : s;
    }
}
