package com.swiftroute.orderservice.service;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.dto.event.TrackingEmailRequestedEvent;
import com.swiftroute.orderservice.dto.response.TenantTrackingConfigResponse;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.OrderTrackingLink;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class TrackingEmailService {

        private final TenantTrackingConfigService trackingConfigService;
        private final OrderTrackingLinkService trackingLinkService;
        private final TrackingEmailTemplateRenderer templateRenderer;
        private final OutboxEventRepository outboxEventRepository;

        @Transactional
        public void enqueueTrackingEmail(
                        Order order,
                        TrackingEmailTrigger trigger) {

                prepareEmail(order, trigger)
                                .ifPresent(this::saveOutboxEvent);
        }

        public Optional<TrackingEmailRequestedEvent> prepareEmail(
                        Order order,
                        TrackingEmailTrigger trigger) {
                if (trigger == TrackingEmailTrigger.NONE
                                || order.getRecipientEmail() == null
                                || order.getRecipientEmail().isBlank()) {
                        return Optional.empty();
                }

                UUID tenantId = order.getTenant().getId();
                var matchingConfig = trackingConfigService.findConfig(tenantId)
                                .filter(config -> config.getEmailTrigger() == trigger);
                if (matchingConfig.isEmpty()) {
                        return Optional.empty();
                }
                TenantTrackingConfigResponse config = matchingConfig.get();

                OrderTrackingLink link = trackingLinkService.getOrCreateLink(
                                tenantId,
                                order.getId());

                String trackingUrl = trackingLinkService.generateTrackingUrl(link);

                Map<String, String> variables = new HashMap<>();

                variables.put("CONTACT_NAME", order.getRecipientName());
                variables.put("ORDER_KEY", order.getExternalOrderCode());
                variables.put("PUBLIC_TRACKING", trackingUrl);
                variables.put("BUSINESS_NAME",
                                order.getTenant().getBusinessName());

                String subject = templateRenderer.render(
                                config.getEmailSubject(),
                                variables,
                                false);

                String body = templateRenderer.render(
                                config.getEmailBody(),
                                variables,
                                false);

                return Optional.of(new TrackingEmailRequestedEvent(
                                UUID.randomUUID(),
                                Instant.now(),
                                tenantId,
                                order.getId(),
                                order.getRecipientEmail(),
                                config.getEmailSenderName(),
                                subject,
                                body));
        }

        private void saveOutboxEvent(TrackingEmailRequestedEvent event) {
                OutboxEvent outboxEvent = OutboxEvent.builder()
                                .eventId(event.eventId())
                                .aggregateType("ORDER")
                                .aggregateId(event.orderId())
                                .eventType("TRACKING_EMAIL_REQUESTED")
                                .payload(event)
                                .build();

                outboxEventRepository.save(outboxEvent);
        }
}
