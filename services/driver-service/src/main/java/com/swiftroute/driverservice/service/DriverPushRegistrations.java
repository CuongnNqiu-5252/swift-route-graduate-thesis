package com.swiftroute.driverservice.service;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Service;

import com.swiftroute.driverservice.entity.DriverDevice;
import com.swiftroute.driverservice.exception.AppException;
import com.swiftroute.driverservice.exception.ErrorCode;
import com.swiftroute.driverservice.repository.DriverDeviceRepository;
import com.swiftroute.driverservice.security.TenantPermissionRegistry;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class DriverPushRegistrations {
    private static final Duration RETENTION = Duration.ofDays(30);
    private static final RedisScript<Long> REGISTER = RedisScript.of("""
            if redis.call('GET', KEYS[1]) == '' then return 0 end
            redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
            redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
            return 1
            """, Long.class);

    private final DriverDeviceRepository devices;
    private final StringRedisTemplate redis;

    public void register(UUID tenantId, UUID userId, UUID sessionId, String installationId) {
        requireActiveDevice(tenantId, userId, sessionId);
        redis.execute(REGISTER, List.of(sessionKey(sessionId), ownerKey(installationId)),
                installationId, sessionId.toString(), Long.toString(RETENTION.toSeconds()));
    }

    public void unregister(UUID tenantId, UUID userId, UUID sessionId) {
        requireActiveDevice(tenantId, userId, sessionId);
        // A registration already in flight must not restore this session after logout.
        redis.opsForValue().set(sessionKey(sessionId), "", RETENTION);
    }

    public Optional<String> findCurrent(UUID tenantId, UUID userId) {
        return devices.findByTenantIdAndUserIdAndRevokedAtIsNull(tenantId, userId)
                .map(DriverDevice::getSessionId)
                .filter(sessionId -> !TenantPermissionRegistry.isSessionRevoked(sessionId)
                        && !Boolean.TRUE.equals(redis.hasKey("auth:revoked-session:" + sessionId)))
                .flatMap(sessionId -> {
                    String installationId = redis.opsForValue().get(sessionKey(sessionId));
                    if (installationId == null || installationId.isEmpty()) {
                        return Optional.empty();
                    }
                    // A shared device can activate another account using the same Firebase installation.
                    String owner = redis.opsForValue().get(ownerKey(installationId));
                    return sessionId.toString().equals(owner) ? Optional.of(installationId) : Optional.empty();
                });
    }

    private void requireActiveDevice(UUID tenantId, UUID userId, UUID sessionId) {
        if (tenantId == null || sessionId == null || devices.findBySessionId(sessionId)
                .filter(device -> device.getRevokedAt() == null && userId.equals(device.getUserId())
                        && tenantId.equals(device.getTenantId()))
                .isEmpty()) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
    }

    private static String sessionKey(UUID sessionId) {
        return "driver-push:session:" + sessionId;
    }

    private static String ownerKey(String installationId) {
        return "driver-push:installation:" + installationId;
    }
}
