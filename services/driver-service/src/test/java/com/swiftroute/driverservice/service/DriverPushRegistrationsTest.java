package com.swiftroute.driverservice.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import com.swiftroute.driverservice.entity.DriverDevice;
import com.swiftroute.driverservice.exception.AppException;
import com.swiftroute.driverservice.repository.DriverDeviceRepository;

class DriverPushRegistrationsTest {
    private final UUID tenantId = UUID.randomUUID();
    private final UUID userId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();
    private final DriverDevice device = DriverDevice.builder()
            .tenantId(tenantId).userId(userId).sessionId(sessionId).build();
    private final DriverDeviceRepository devices = mock(DriverDeviceRepository.class);
    private final StringRedisTemplate redis = mock(StringRedisTemplate.class);
    private final DriverPushRegistrations registrations = new DriverPushRegistrations(devices, redis);

    @Test
    void anotherUsersSessionCannotRegisterOrUnregister() {
        when(devices.findBySessionId(sessionId)).thenReturn(Optional.of(device));
        UUID otherUser = UUID.randomUUID();

        assertThrows(AppException.class, () -> registrations.register(tenantId, otherUser, sessionId, "fid"));
        assertThrows(AppException.class, () -> registrations.unregister(tenantId, otherUser, sessionId));
        verifyNoInteractions(redis);
    }

    @Test
    void revokedSessionDoesNotReceivePush() {
        when(devices.findByTenantIdAndUserIdAndRevokedAtIsNull(tenantId, userId)).thenReturn(Optional.of(device));
        when(redis.hasKey("auth:revoked-session:" + sessionId)).thenReturn(true);

        assertTrue(registrations.findCurrent(tenantId, userId).isEmpty());
    }

    @Test
    @SuppressWarnings("unchecked")
    void installationFollowsItsMostRecentSession() {
        when(devices.findByTenantIdAndUserIdAndRevokedAtIsNull(tenantId, userId)).thenReturn(Optional.of(device));
        ValueOperations<String, String> values = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        when(values.get("driver-push:session:" + sessionId)).thenReturn("fid");
        when(values.get("driver-push:installation:fid"))
                .thenReturn(sessionId.toString(), UUID.randomUUID().toString());

        assertEquals(Optional.of("fid"), registrations.findCurrent(tenantId, userId));
        assertTrue(registrations.findCurrent(tenantId, userId).isEmpty());
    }
}
