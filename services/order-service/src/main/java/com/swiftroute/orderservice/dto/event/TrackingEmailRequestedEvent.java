package com.swiftroute.orderservice.dto.event;

import java.time.Instant;
import java.util.UUID;

public record TrackingEmailRequestedEvent(
        UUID eventId,
        Instant occurredAt,
        UUID tenantId,
        UUID orderId,
        String recipientEmail,
        String senderName,
        String subject,
        String body) {
}
