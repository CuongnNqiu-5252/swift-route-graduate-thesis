package com.swiftroute.authservice.service;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import lombok.extern.slf4j.Slf4j;

@Component
@Slf4j
public class TenantDetailsClient {
    private final RestClient client;
    private final String key;
    public TenantDetailsClient(@Value("${order-service.url:http://order-service:8082}") String url,
            @Value("${tenant.internal-key:}") String key) {
        var factory = new JdkClientHttpRequestFactory();
        factory.setReadTimeout(java.time.Duration.ofSeconds(5));
        client = RestClient.builder().baseUrl(url).requestFactory(factory).build();
        this.key = key;
    }
    public String businessName(UUID tenantId) {
        if (key.isBlank()) throw new IllegalStateException("Tenant service credential is not configured");
        var body = client.get().uri("/internal/tenants/" + tenantId).header("X-Service-Key", key)
                .retrieve().body(new ParameterizedTypeReference<Map<String, Object>>() {});
        if (body == null || body.get("businessName") == null) throw new IllegalStateException("Business not found");
        return body.get("businessName").toString();
    }

    public Map<UUID, String> businessNames(List<UUID> tenantIds) {
        if (key.isBlank()) return Map.of();
        try {
            var names = client.post().uri("/internal/tenants/business-names").header("X-Service-Key", key)
                    .body(tenantIds).retrieve().body(new ParameterizedTypeReference<Map<UUID, String>>() {});
            return names == null ? Map.of() : names;
        } catch (RestClientException unavailable) {
            log.warn("Could not load business names for tenant memberships: {}", unavailable.getClass().getSimpleName());
            return Map.of();
        }
    }
}
