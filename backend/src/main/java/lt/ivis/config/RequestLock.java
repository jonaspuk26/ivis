package lt.ivis.config;

import org.springframework.stereotype.Component;

import java.util.concurrent.locks.ReentrantLock;

/**
 * Vienas globalus užraktas visoms API užklausoms ir fono siuntėjui.
 * Node versija veikė vienu giju (serialiai); čia tai išlaikoma, kad rezervavimo
 * patikrinimas ir keitimas negalėtų įsiterpti tarp dviejų gijų.
 */
@Component
public class RequestLock extends ReentrantLock {
}
