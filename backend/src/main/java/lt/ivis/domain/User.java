package lt.ivis.domain;

/**
 * Prisijungusio vartotojas (Darbuotojas + Paskyra + Rolė). Atitinka Node objektą.
 * Slaptažodžio maiša čia – tik prisijungimo tikrinimui, niekada neišsiunčiama į klientą.
 */
public record User(
        String id,
        String code,
        String fullName,
        String email,
        String username,
        String paskyraId,
        String role,
        String departmentId,
        String departmentName,
        boolean active,
        String passwordHash,
        long failedLogins,
        String lockedUntil
) {
}
