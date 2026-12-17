package com.swiftroute.orderservice.service;

import java.time.Instant;
import java.util.UUID;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.dto.event.TrackingEmailRequestedEvent;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.TenantCustomField;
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
        @org.springframework.beans.factory.annotation.Autowired
        private TenantCustomFieldService customFields;

        @Transactional
        public void enqueueTrackingEmail(Order order, TrackingEmailTrigger trigger) {
                enqueue(order, trigger, tenant -> customFields.list(tenant));
        }

        @Transactional
        public void enqueueTrackingEmails(Iterable<Order> orders, TrackingEmailTrigger trigger) {
                var definitions = new HashMap<UUID, List<TenantCustomField>>();
                for (Order order : orders) {
                        enqueue(order, trigger, tenant -> definitions.computeIfAbsent(tenant, customFields::list));
                }
        }

        private void enqueue(Order order, TrackingEmailTrigger trigger,
                        Function<UUID, List<TenantCustomField>> definitions) {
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

                var variables = new HashMap<>(
                        TrackingEmailVariable.valuesFor(order, trackingLinkService.generateTrackingUrl(link.get())));
                Map<String, TrackingEmailTemplateRenderer.ImageField> images = Map.of();
                if (!order.getCustomFields().isEmpty()) {
                        var fields = definitions.apply(tenantId);
                        variables.putAll(CustomFieldEmailVariables.forOrder(order.getCustomFields(), fields));
                        images = CustomFieldEmailVariables.imagesForOrder(order.getCustomFields(), fields);
                }
                var template = config.get();
                var event = new TrackingEmailRequestedEvent(
                                UUID.randomUUID(), Instant.now(), tenantId, order.getId(),
                                recipientEmail.trim(),
                                template.getEmailSenderName(),
                                templateRenderer.renderSubject(template.getEmailSubject(), variables),
                                templateRenderer.renderBody(template.getEmailBody(), variables, images));
                outboxEventRepository.save(OutboxEvent.builder()
                                .eventId(event.eventId())
                                .aggregateType("ORDER")
                                .aggregateId(order.getId())
                                .eventType(RecipientDeliveryEvents.TRACKING_EMAIL_REQUESTED)
                                .payload(event)
                                .build());
        }
}
