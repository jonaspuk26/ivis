package lt.ivis.web;

/** Klaida, kurią matys klientas: HTTP statusas ir lietuviškas pranešimas (atitinka Node ApiError). */
public class ApiException extends RuntimeException {
    private final int status;

    public ApiException(int status, String message) {
        super(message);
        this.status = status;
    }

    public int getStatus() {
        return status;
    }

    /** Patogus sutrumpinimas: throw ApiException.fail(422, "...") */
    public static ApiException fail(int status, String message) {
        return new ApiException(status, message);
    }
}
