package com.swiftroute.orderservice.service;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;

import com.swiftroute.orderservice.entity.DeliveryAttempt;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.TenantTrackingConfig;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.repository.TenantTrackingConfigRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
class RecipientDeliveryEvents {
    static final String STARTED = "order.delivery_started.v1";
    static final String FAILED = "order.recipient_delivery_failed.v1";
    static final String COMPLETED = "order.recipient_delivery_completed.v1";
    static final String TRACKING_EMAIL_REQUESTED = "order.tracking_email_requested.v1";
    static final Set<String> ROUTING_KEYS = Set.of(STARTED, FAILED, COMPLETED,
            TRACKING_EMAIL_REQUESTED);
    private final TenantTrackingConfigRepository tenantTrackingConfigRepository;
    private final OutboxEventRepository outbox;

    void recordResult(DeliveryAttempt attempt) {
        TenantTrackingConfig config = tenantTrackingConfigRepository.findById(attempt.getTenantId())
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND));
        if (config.getEmailTrigger() == TrackingEmailTrigger.NONE) {
            return;
        }
        UUID eventId = UUID.randomUUID();
        outbox.save(OutboxEvent.builder()
                .eventId(eventId)
                .aggregateType("DELIVERY_TASK")
                .aggregateId(attempt.getTask().getId())
                .eventType("SUCCESS".equals(attempt.getOutcome()) ? COMPLETED : FAILED)
                .payload(Map.of(
                        "event_id", eventId.toString(),
                        "tenant_id", attempt.getTenantId().toString(),
                        "order_id", attempt.getOrder().getId().toString(),
                        "attempt_number", attempt.getAttemptNumber(),
                        "occurred_at", attempt.getCompletedAt().toString()))
                .build());
    }
}
