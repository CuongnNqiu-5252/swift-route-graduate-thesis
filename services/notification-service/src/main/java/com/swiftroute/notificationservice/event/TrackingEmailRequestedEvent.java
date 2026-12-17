package com.swiftroute.notificationservice.event;

import java.time.Instant;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonProperty;

public record TrackingEmailRequestedEvent(
        @JsonProperty("event_id") UUID eventId,
        @JsonProperty("occurred_at") Instant occurredAt,
        @JsonProperty("tenant_id") UUID tenantId,
        @JsonProperty("order_id") UUID orderId,
        @JsonProperty("recipient_email") String recipientEmail,
        @JsonProperty("sender_name") String senderName,
        String subject,
        String body) {
}
