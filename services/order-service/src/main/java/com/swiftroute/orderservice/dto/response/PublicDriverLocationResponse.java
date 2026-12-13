package com.swiftroute.orderservice.dto.response;

import java.time.Instant;

/**
 * Customer-safe live driver coordinates without exposing internal driver or order UUIDs.
 */
public record PublicDriverLocationResponse(
        double lat,
        double lng,
        Double accuracyM,
        Double speedMps,
        Double speedKmh,
        Double bearing,
        Instant recordedAt) {
}
