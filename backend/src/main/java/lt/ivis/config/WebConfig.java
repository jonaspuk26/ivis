package lt.ivis.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lt.ivis.web.ApiException;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Užraktas API užklausoms ir saugos antraštės visiems atsakymams (kaip Node sendReply). */
@Configuration
public class WebConfig implements WebMvcConfigurer {
    private static final String CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'";
    private final RequestLock lock;

    public WebConfig(RequestLock lock) {
        this.lock = lock;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                response.setHeader("X-Content-Type-Options", "nosniff");
                response.setHeader("X-Frame-Options", "DENY");
                response.setHeader("Content-Security-Policy", CSP);
                if (request.getRequestURI().startsWith("/api/")) response.setHeader("Cache-Control", "no-store");
                lock.lock();
                return true;
            }

            @Override
            public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
                if (lock.isHeldByCurrentThread()) lock.unlock();
            }
        }).addPathPatterns("/api/**");
    }
}
