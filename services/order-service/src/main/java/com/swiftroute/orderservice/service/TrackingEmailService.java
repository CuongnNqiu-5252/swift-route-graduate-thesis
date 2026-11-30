package com.swiftroute.orderservice.service;

import java.time.Instant;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.dto.event.TrackingEmailRequestedEvent;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;
import com.swiftroute.orderservice.service.tracking.TrackingEmailVariable;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class TrackingEmailService {

        private final TenantTrackingConfigService trackingConfigService;
        private final OrderTrackingLinkService trackingLinkService;
        private final TrackingEmailTemplateRenderer templateRenderer;
        private final OutboxEventRepository outboxEventRepository;

        @Transactional
        public void enqueueTrackingEmail(Order order, TrackingEmailTrigger trigger) {
                String recipientEmail = order.getRecipientEmail();
                if (trigger == TrackingEmailTrigger.NONE || recipientEmail == null || recipientEmail.isBlank()) {
                        return;
                }

                UUID tenantId = order.getTenant().getId();
                var config = trackingConfigService.findConfig(tenantId)
                                .filter(value -> value.getEmailTrigger() == trigger)
                                .filter(value -> !value.getEmailSubject().isBlank())
                                .filter(value -> templateRenderer.includesTrackingLink(value.getEmailBody()));
                if (config.isEmpty()) {
                        return;
                }
                var link = trackingLinkService.findOrCreateActiveLink(tenantId, order.getId());
                if (link.isEmpty() || outboxEventRepository.existsByAggregateIdAndEventType(
                                order.getId(), RecipientDeliveryEvents.TRACKING_EMAIL_REQUESTED)) {
                        return;
                }

                var variables = TrackingEmailVariable.valuesFor(order, trackingLinkService.generateTrackingUrl(link.get()));
                var template = config.get();
                var event = new TrackingEmailRequestedEvent(
                                UUID.randomUUID(), Instant.now(), tenantId, order.getId(),
                                recipientEmail.trim(),
                                template.getEmailSenderName(),
                                templateRenderer.renderSubject(template.getEmailSubject(), variables),
                                templateRenderer.renderBody(template.getEmailBody(), variables));
                outboxEventRepository.save(OutboxEvent.builder()
                                .eventId(event.eventId())
                                .aggregateType("ORDER")
                                .aggregateId(order.getId())
                                .eventType(RecipientDeliveryEvents.TRACKING_EMAIL_REQUESTED)
                                .payload(event)
                                .build());
        }
}
