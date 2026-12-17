package com.swiftroute.notificationservice.client;

import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import com.fasterxml.jackson.annotation.JsonProperty;

@Component
@ConditionalOnProperty(name = "driver-push.enabled", havingValue = "true")
public class DriverPushRegistrationClient {
    private final RestClient drivers;

    DriverPushRegistrationClient(@Value("${DRIVER_SERVICE_URL:http://localhost:8083}") String driverUrl,
            @Value("${TENANT_INTERNAL_KEY:}") String serviceKey) {
        if (serviceKey.isBlank()) {
            throw new IllegalStateException("Set TENANT_INTERNAL_KEY before enabling driver push");
        }
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(2));
        factory.setReadTimeout(Duration.ofSeconds(4));
        drivers = RestClient.builder().baseUrl(driverUrl).defaultHeader("X-Service-Key", serviceKey)
                .requestFactory(factory).build();
    }

    public Optional<String> findCurrent(UUID tenantId, UUID userId) {
        var response = drivers.get()
                .uri("/internal/fleet/{tenantId}/driver-push-registrations/{userId}", tenantId, userId)
                .retrieve().toEntity(Registration.class);
        if (response.getStatusCode().value() == 204) {
            return Optional.empty();
        }
        if (response.getBody() == null || response.getBody().installationId() == null) {
            throw new IllegalStateException("Driver Service returned no push registration");
        }
        return Optional.of(response.getBody().installationId());
    }

    private record Registration(@JsonProperty("installation_id") String installationId) {
    }
}
