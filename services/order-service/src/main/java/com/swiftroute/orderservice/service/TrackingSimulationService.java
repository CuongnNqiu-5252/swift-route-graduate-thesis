package com.swiftroute.orderservice.service;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.entity.enums.OrderStatus;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Live order, dispatch-plan, and fleet GPS tracking stream via Server-Sent
 * Events (SSE)
 * backed by Redis position snapshots.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class TrackingSimulationService {

    private static final Duration SNAPSHOT_TTL = Duration.ofMinutes(10);
    private static final String DRIVER_KEY_PREFIX = "tracking:driver:";
    private static final String FLEET_KEY_PREFIX = "tracking:fleet:";
    private static final String DRIVER_SERVICE_GEO_PREFIX = "driver:locations:";
    private static final String DRIVER_SERVICE_STATE_PREFIX = "driver:location:";
    private static final String STREAM_KEY_PREFIX = "tracking:stream:";

    public record DriverPositionSnapshot(
            UUID driverId,
            double lat,
            double lng,
            Double accuracyM,
            Double speedMps,
            Double bearing,
            Instant recordedAt,
            long sequence) {
    }

    private final Map<UUID, List<SseEmitter>> orderEmitters = new ConcurrentHashMap<>();
    private final Map<UUID, List<SseEmitter>> publicOrderEmitters = new ConcurrentHashMap<>();
    private final Map<UUID, List<SseEmitter>> fleetEmitters = new ConcurrentHashMap<>();
    private final Map<UUID, DriverPositionSnapshot> latestDriverPositions = new ConcurrentHashMap<>();
    private final Map<UUID, Map<UUID, DriverPositionSnapshot>> latestFleetPositions = new ConcurrentHashMap<>();
    private final StringRedisTemplate redis;
    private final ObjectMapper objectMapper;

    /**
     * Kept as a no-op for compatibility with existing callers/tests after route
     * simulation removal.
     */
    public void shutdownScheduler() {
        // No background simulation scheduler is active.
    }

    /**
     * Kept as a constant-false stub for compatibility with existing tests; does not
     * query Redis.
     */
    public boolean isSimulationActive(UUID streamKey) {
        return false;
    }

    public SseEmitter subscribe(UUID streamKey) {
        SseEmitter emitter = new SseEmitter(1_800_000L);
        List<SseEmitter> emitters = orderEmitters.computeIfAbsent(streamKey, ignored -> new CopyOnWriteArrayList<>());
        emitters.add(emitter);

        emitter.onCompletion(() -> removeEmitter(streamKey, emitter));
        emitter.onTimeout(() -> removeEmitter(streamKey, emitter));
        emitter.onError(error -> removeEmitter(streamKey, emitter));

        try {
            emitter.send(SseEmitter.event()
                    .name("connected")
                    .reconnectTime(3_000L)
                    .data(Map.of(
                            "order_id", streamKey.toString(),
                            "status", "CONNECTED",
                            "simulating", false,
                            "paused", false,
                            "server_time", Instant.now().toString())));
            readSnapshot(STREAM_KEY_PREFIX + streamKey).ifPresent(snapshot -> {
                try {
                    emitter.send(SseEmitter.event()
                            .name("location_snapshot")
                            .data(locationPayload(streamKey, snapshot, "SNAPSHOT")));
                } catch (IOException error) {
                    removeEmitter(streamKey, emitter);
                }
            });
        } catch (IOException error) {
            removeEmitter(streamKey, emitter);
        }
        return emitter;
    }

    /**
     * Subscribes an unauthenticated recipient to a sanitized public SSE stream for an order.
     * Never emits internal order, driver, or tenant UUIDs.
     */
    public SseEmitter subscribePublicOrder(UUID orderId, UUID assignedDriverId, OrderStatus currentStatus) {
        SseEmitter emitter = new SseEmitter(1_800_000L);
        List<SseEmitter> emitters = publicOrderEmitters.computeIfAbsent(
                orderId, ignored -> new CopyOnWriteArrayList<>());
        emitters.add(emitter);

        emitter.onCompletion(() -> removeFromEmitters(publicOrderEmitters, orderId, emitter));
        emitter.onTimeout(() -> removeFromEmitters(publicOrderEmitters, orderId, emitter));
        emitter.onError(error -> removeFromEmitters(publicOrderEmitters, orderId, emitter));

        boolean liveActive = currentStatus == OrderStatus.IN_TRANSIT;
        try {
            emitter.send(SseEmitter.event()
                    .name("connected")
                    .reconnectTime(3_000L)
                    .data(Map.of(
                            "status", "CONNECTED",
                            "order_status", currentStatus != null ? currentStatus.name() : "UNKNOWN",
                            "live_tracking_active", liveActive,
                            "server_time", Instant.now().toString())));
            if (liveActive) {
                getLatestOrderPosition(orderId, assignedDriverId).ifPresent(snapshot -> {
                    try {
                        emitter.send(SseEmitter.event()
                                .name("location_snapshot")
                                .data(publicLocationPayload(snapshot, "SNAPSHOT")));
                    } catch (IOException error) {
                        removeFromEmitters(publicOrderEmitters, orderId, emitter);
                    }
                });
            }
        } catch (IOException error) {
            removeFromEmitters(publicOrderEmitters, orderId, emitter);
        }
        return emitter;
    }

    /**
     * Resolves the freshest non-expired driver GPS snapshot for an order from either
     * the per-order stream key or the assigned driver's global position cache.
     */
    public Optional<DriverPositionSnapshot> getLatestOrderPosition(UUID orderId, UUID assignedDriverId) {
        if (orderId == null) {
            return Optional.empty();
        }
        Instant cutoff = Instant.now().minus(SNAPSHOT_TTL);
        DriverPositionSnapshot orderSnap = readSnapshot(STREAM_KEY_PREFIX + orderId)
                .filter(snap -> snap.recordedAt() != null && !snap.recordedAt().isBefore(cutoff))
                .orElse(null);
        DriverPositionSnapshot driverSnap = assignedDriverId != null
                ? getLatestDriverPosition(assignedDriverId).orElse(null)
                : null;
        if (orderSnap == null) {
            return Optional.ofNullable(driverSnap);
        }
        if (driverSnap == null) {
            return Optional.of(orderSnap);
        }
        int timeOrder = driverSnap.recordedAt().compareTo(orderSnap.recordedAt());
        if (timeOrder > 0 || (timeOrder == 0 && driverSnap.sequence() > orderSnap.sequence())) {
            return Optional.of(driverSnap);
        }
        return Optional.of(orderSnap);
    }

    /**
     * Subscribes to a tenant-wide SSE stream receiving initial snapshots and live
     * GPS
     * updates for every driver currently streaming in the tenant.
     */
    public SseEmitter subscribeFleet(UUID tenantId) {
        SseEmitter emitter = new SseEmitter(1_800_000L);
        List<SseEmitter> emitters = fleetEmitters.computeIfAbsent(tenantId, ignored -> new CopyOnWriteArrayList<>());
        emitters.add(emitter);

        emitter.onCompletion(() -> removeFromEmitters(fleetEmitters, tenantId, emitter));
        emitter.onTimeout(() -> removeFromEmitters(fleetEmitters, tenantId, emitter));
        emitter.onError(error -> removeFromEmitters(fleetEmitters, tenantId, emitter));

        try {
            emitter.send(SseEmitter.event()
                    .name("connected")
                    .reconnectTime(3_000L)
                    .data(Map.of(
                            "tenant_id", tenantId.toString(),
                            "status", "CONNECTED",
                            "server_time", Instant.now().toString())));

            Instant cutoff = Instant.now().minus(SNAPSHOT_TTL);
            Map<UUID, DriverPositionSnapshot> mergedSnapshots = loadSavedFleetSnapshots(tenantId, cutoff);
            List<Map<String, Object>> snapshots = new ArrayList<>();
            for (DriverPositionSnapshot snapshot : mergedSnapshots.values()) {
                snapshots.add(locationPayload(tenantId, snapshot, "SNAPSHOT"));
            }
            if (!snapshots.isEmpty()) {
                emitter.send(SseEmitter.event()
                        .name("fleet_snapshot")
                        .data(snapshots));
            }
        } catch (IOException error) {
            removeFromEmitters(fleetEmitters, tenantId, emitter);
        }
        return emitter;
    }

    public void recordDriverPosition(
            UUID driverId,
            double lat,
            double lng,
            Double accuracyM,
            Double speedMps,
            Double bearing,
            Instant recordedAt,
            long sequence) {
        latestDriverPositions.put(driverId, new DriverPositionSnapshot(
                driverId, lat, lng, accuracyM, speedMps, bearing, recordedAt, sequence));
        writeSnapshot(DRIVER_KEY_PREFIX + driverId, latestDriverPositions.get(driverId));
    }

    public Optional<DriverPositionSnapshot> getLatestDriverPosition(UUID driverId) {
        if (driverId == null) {
            return Optional.empty();
        }
        Instant cutoff = Instant.now().minus(SNAPSHOT_TTL);
        Map<UUID, DriverPositionSnapshot> candidates = new LinkedHashMap<>();

        DriverPositionSnapshot local = latestDriverPositions.get(driverId);
        if (local != null) {
            if (local.recordedAt() != null && !local.recordedAt().isBefore(cutoff)) {
                mergeNewest(candidates, driverId, local);
            } else {
                latestDriverPositions.remove(driverId, local);
            }
        }

        readSnapshot(DRIVER_KEY_PREFIX + driverId)
                .filter(snap -> snap.recordedAt() != null && !snap.recordedAt().isBefore(cutoff))
                .ifPresent(snap -> mergeNewest(candidates, driverId, snap));

        readDriverCacheSnapshot(driverId)
                .filter(snap -> snap.recordedAt() != null && !snap.recordedAt().isBefore(cutoff))
                .ifPresent(snap -> mergeNewest(candidates, driverId, snap));

        return Optional.ofNullable(candidates.get(driverId));
    }

    public void broadcastDriverLocation(
            UUID streamKey,
            UUID driverId,
            double lat,
            double lng,
            Double accuracyM,
            Double speedMps,
            Double bearing,
            Instant recordedAt,
            long sequence) {
        DriverPositionSnapshot snapshot = new DriverPositionSnapshot(
                driverId, lat, lng, accuracyM, speedMps, bearing, recordedAt, sequence);
        writeSnapshot(STREAM_KEY_PREFIX + streamKey, snapshot);
        Map<String, Object> payload = locationPayload(streamKey, snapshot, "LIVE");
        send(streamKey, "location_update", payload);
        if (publicOrderEmitters.containsKey(streamKey)) {
            sendToEmitters(publicOrderEmitters, streamKey, "location_update",
                    publicLocationPayload(snapshot, "LIVE"));
        }
    }

    /**
     * Records a driver's latest position for the tenant and pushes a live update
     * to every dispatcher subscribed to the tenant fleet SSE stream.
     */
    public void broadcastFleetDriverLocation(
            UUID tenantId,
            UUID driverId,
            double lat,
            double lng,
            Double accuracyM,
            Double speedMps,
            Double bearing,
            Instant recordedAt,
            long sequence) {
        if (tenantId == null || driverId == null)
            return;
        DriverPositionSnapshot snapshot = new DriverPositionSnapshot(
                driverId, lat, lng, accuracyM, speedMps, bearing, recordedAt, sequence);
        latestFleetPositions
                .computeIfAbsent(tenantId, ignored -> new ConcurrentHashMap<>())
                .put(driverId, snapshot);
        writeFleetSnapshot(tenantId, driverId, snapshot);
        Map<String, Object> payload = locationPayload(tenantId, snapshot, "LIVE");
        sendToEmitters(fleetEmitters, tenantId, "location_update", payload);
    }

    private void writeFleetSnapshot(UUID tenantId, UUID driverId, DriverPositionSnapshot snapshot) {
        try {
            var hashOps = redis.opsForHash();
            if (hashOps == null)
                return;
            String key = FLEET_KEY_PREFIX + tenantId;
            hashOps.put(key, driverId.toString(), objectMapper.writeValueAsString(snapshot));
            redis.expire(key, SNAPSHOT_TTL);
        } catch (JsonProcessingException | RuntimeException error) {
            log.warn("Unable to persist fleet tracking snapshot for tenant {}: {}", tenantId, error.getMessage());
        }
    }

    private Map<UUID, DriverPositionSnapshot> loadSavedFleetSnapshots(UUID tenantId, Instant cutoff) {
        Map<UUID, DriverPositionSnapshot> merged = new LinkedHashMap<>();
        Map<UUID, DriverPositionSnapshot> inMemory = latestFleetPositions.get(tenantId);
        if (inMemory != null) {
            inMemory.entrySet().removeIf(entry -> entry.getValue().recordedAt().isBefore(cutoff));
            inMemory.forEach((driverId, snapshot) -> mergeNewest(merged, driverId, snapshot));
        }

        try {
            var hashOps = redis.opsForHash();
            if (hashOps != null) {
                Map<Object, Object> persisted = hashOps.entries(FLEET_KEY_PREFIX + tenantId);
                if (persisted != null) {
                    for (Object rawValue : persisted.values()) {
                        if (rawValue == null)
                            continue;
                        try {
                            DriverPositionSnapshot snap = objectMapper.readValue(
                                    rawValue.toString(), DriverPositionSnapshot.class);
                            if (!snap.recordedAt().isBefore(cutoff)) {
                                mergeNewest(merged, snap.driverId(), snap);
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }
            }

            var zsetOps = redis.opsForZSet();
            if (zsetOps != null) {
                Set<String> memberIds = zsetOps.range(DRIVER_SERVICE_GEO_PREFIX + tenantId, 0, -1);
                if (memberIds != null) {
                    for (String memberId : memberIds) {
                        try {
                            UUID driverId = UUID.fromString(memberId);
                            readDriverCacheSnapshot(driverId)
                                    .filter(snap -> !snap.recordedAt().isBefore(cutoff))
                                    .ifPresent(snap -> mergeNewest(merged, driverId, snap));
                            readSnapshot(DRIVER_KEY_PREFIX + driverId)
                                    .filter(snap -> !snap.recordedAt().isBefore(cutoff))
                                    .ifPresent(snap -> mergeNewest(merged, driverId, snap));
                        } catch (IllegalArgumentException ignored) {
                        }
                    }
                }
            }
        } catch (RuntimeException error) {
            log.debug("Unable to restore fleet snapshots from Redis for tenant {}: {}", tenantId, error.getMessage());
        }
        return merged;
    }

    private Optional<DriverPositionSnapshot> readDriverCacheSnapshot(UUID driverUserId) {
        try {
            var hashOps = redis.opsForHash();
            if (hashOps == null)
                return Optional.empty();
            Map<Object, Object> fields = hashOps.entries(DRIVER_SERVICE_STATE_PREFIX + driverUserId);
            if (fields == null || fields.isEmpty() || fields.get("lat") == null || fields.get("lng") == null) {
                return Optional.empty();
            }
            double lat = Double.parseDouble(fields.get("lat").toString());
            double lng = Double.parseDouble(fields.get("lng").toString());
            Double accuracy = parseOptionalDouble(fields.get("accuracy_m"));
            Double speed = parseOptionalDouble(fields.get("speed_mps"));
            Double bearing = parseOptionalDouble(fields.get("bearing"));
            Instant recordedAt = fields.get("recorded_at") != null && !fields.get("recorded_at").toString().isBlank()
                    ? Instant.parse(fields.get("recorded_at").toString())
                    : Instant.now();
            long sequence = fields.get("sequence") != null && !fields.get("sequence").toString().isBlank()
                    ? Long.parseLong(fields.get("sequence").toString())
                    : recordedAt.toEpochMilli();
            return Optional.of(new DriverPositionSnapshot(
                    driverUserId, lat, lng, accuracy, speed, bearing, recordedAt, sequence));
        } catch (Exception error) {
            log.debug("Unable to parse cached driver location for {}: {}", driverUserId, error.getMessage());
            return Optional.empty();
        }
    }

    private static void mergeNewest(
            Map<UUID, DriverPositionSnapshot> target,
            UUID driverId,
            DriverPositionSnapshot candidate) {
        target.merge(driverId, candidate, (existing, next) -> next.sequence() >= existing.sequence() ? next : existing);
    }

    private static Double parseOptionalDouble(Object raw) {
        if (raw == null)
            return null;
        String text = raw.toString().trim();
        return text.isEmpty() ? null : Double.parseDouble(text);
    }

    public void broadcastStatus(UUID orderId, String status, String message, UUID driverId) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("order_id", orderId.toString());
        payload.put("status", status);
        payload.put("message", message);
        payload.put("timestamp", Instant.now().toString());
        if (driverId != null)
            payload.put("driver_id", driverId.toString());
        send(orderId, "status_update", payload);

        if (publicOrderEmitters.containsKey(orderId)) {
            Map<String, Object> publicPayload = new LinkedHashMap<>();
            publicPayload.put("status", status);
            publicPayload.put("live_tracking_active", OrderStatus.IN_TRANSIT.name().equals(status));
            publicPayload.put("timestamp", Instant.now().toString());
            sendToEmitters(publicOrderEmitters, orderId, "status_update", publicPayload);

            if (OrderStatus.DELIVERED.name().equals(status)
                    || OrderStatus.RETURNED.name().equals(status)
                    || OrderStatus.CANCELLED.name().equals(status)) {
                List<SseEmitter> terminalEmitters = publicOrderEmitters.remove(orderId);
                if (terminalEmitters != null) {
                    for (SseEmitter emitter : new ArrayList<>(terminalEmitters)) {
                        try {
                            emitter.complete();
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
        }
    }

    @Scheduled(fixedDelay = 20_000L)
    public void heartbeat() {
        String serverTime = Instant.now().toString();
        orderEmitters.keySet().forEach(orderId -> send(orderId, "heartbeat", Map.of(
                "order_id", orderId.toString(),
                "server_time", serverTime)));
        publicOrderEmitters.keySet().forEach(orderId -> sendToEmitters(publicOrderEmitters, orderId, "heartbeat",
                Map.of("server_time", serverTime)));
        fleetEmitters.keySet().forEach(tenantId -> sendToEmitters(fleetEmitters, tenantId, "heartbeat", Map.of(
                "tenant_id", tenantId.toString(),
                "server_time", serverTime)));
    }

    private void send(UUID orderId, String eventName, Object payload) {
        sendToEmitters(orderEmitters, orderId, eventName, payload);
    }

    private void removeEmitter(UUID orderId, SseEmitter emitter) {
        removeFromEmitters(orderEmitters, orderId, emitter);
    }

    private void sendToEmitters(
            Map<UUID, List<SseEmitter>> emitterMap,
            UUID key,
            String eventName,
            Object payload) {
        List<SseEmitter> emitters = emitterMap.get(key);
        if (emitters == null)
            return;
        for (SseEmitter emitter : new ArrayList<>(emitters)) {
            try {
                emitter.send(SseEmitter.event().name(eventName).data(payload));
            } catch (Exception error) {
                removeFromEmitters(emitterMap, key, emitter);
            }
        }
    }

    private void removeFromEmitters(
            Map<UUID, List<SseEmitter>> emitterMap,
            UUID key,
            SseEmitter emitter) {
        List<SseEmitter> emitters = emitterMap.get(key);
        if (emitters == null)
            return;
        emitters.remove(emitter);
        if (emitters.isEmpty())
            emitterMap.remove(key, emitters);
    }

    private Map<String, Object> locationPayload(
            UUID streamKey,
            DriverPositionSnapshot snapshot,
            String status) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("stream_id", streamKey.toString());
        payload.put("driver_id", snapshot.driverId().toString());
        payload.put("lat", snapshot.lat());
        payload.put("lng", snapshot.lng());
        payload.put("accuracy_m", snapshot.accuracyM());
        payload.put("speed_mps", snapshot.speedMps());
        payload.put("speed_kmh", snapshot.speedMps() != null ? snapshot.speedMps() * 3.6 : 30.0);
        payload.put("bearing", snapshot.bearing());
        payload.put("recorded_at", snapshot.recordedAt().toString());
        payload.put("sequence", snapshot.sequence());
        payload.put("status", status);
        return payload;
    }

    private Map<String, Object> publicLocationPayload(
            DriverPositionSnapshot snapshot,
            String status) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("lat", snapshot.lat());
        payload.put("lng", snapshot.lng());
        payload.put("accuracy_m", snapshot.accuracyM());
        payload.put("speed_mps", snapshot.speedMps());
        payload.put("speed_kmh", snapshot.speedMps() != null ? snapshot.speedMps() * 3.6 : null);
        payload.put("bearing", snapshot.bearing());
        payload.put("recorded_at", snapshot.recordedAt().toString());
        payload.put("sequence", snapshot.sequence());
        payload.put("status", status);
        return payload;
    }

    private void writeSnapshot(String key, DriverPositionSnapshot snapshot) {
        try {
            redis.opsForValue().set(key, objectMapper.writeValueAsString(snapshot), SNAPSHOT_TTL);
        } catch (JsonProcessingException | RuntimeException error) {
            log.warn("Unable to persist tracking snapshot {}: {}", key, error.getMessage());
        }
    }

    private Optional<DriverPositionSnapshot> readSnapshot(String key) {
        try {
            String value = redis.opsForValue().get(key);
            if (value == null || value.isBlank())
                return Optional.empty();
            return Optional.of(objectMapper.readValue(value, DriverPositionSnapshot.class));
        } catch (Exception error) {
            log.warn("Unable to restore tracking snapshot {}: {}", key, error.getMessage());
            return Optional.empty();
        }
    }
}
