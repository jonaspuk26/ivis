package lt.ivis.support;

import lt.ivis.config.IvisProperties;
import lt.ivis.web.ApiException;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.util.HexFormat;

/**
 * Slaptažodžiai (NS03). Formatas tas pats kaip Node versijoje:
 * pbkdf2_sha256$iteracijos$druskaHex$maišaHex – todėl senos paskyros veikia be perkodavimo.
 */
@Component
public class Passwords {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final int iterations;

    public Passwords(IvisProperties props) {
        this.iterations = props.pbkdf2Iterations();
    }

    public String hash(String password) {
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        byte[] dk = derive(password, salt, iterations);
        HexFormat hex = HexFormat.of();
        return "pbkdf2_sha256$" + iterations + "$" + hex.formatHex(salt) + "$" + hex.formatHex(dk);
    }

    public boolean matches(String password, String stored) {
        if (password == null || stored == null) return false;
        String[] parts = stored.split("\\$");
        if (parts.length != 4 || !parts[0].equals("pbkdf2_sha256")) return false;
        HexFormat hex = HexFormat.of();
        byte[] salt = hex.parseHex(parts[2]);
        byte[] expected = hex.parseHex(parts[3]);
        byte[] actual = derive(password, salt, Integer.parseInt(parts[1]));
        return java.security.MessageDigest.isEqual(expected, actual);
    }

    /** Naujo slaptažodžio tikrinimas: bent 8 simboliai. */
    public String checkNew(Object pw) {
        if (!(pw instanceof String s) || s.length() < 8) {
            throw ApiException.fail(422, "Slaptažodis turi būti bent 8 simbolių.");
        }
        return s;
    }

    private static byte[] derive(String password, byte[] salt, int iter) {
        try {
            KeySpec spec = new PBEKeySpec(password.toCharArray(), salt, iter, 256);
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
