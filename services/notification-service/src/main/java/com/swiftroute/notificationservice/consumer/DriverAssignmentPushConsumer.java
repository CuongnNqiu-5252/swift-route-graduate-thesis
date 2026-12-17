package com.swiftroute.notificationservice.consumer;

import java.util.UUID;

import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.notificationservice.client.DriverPushRegistrationClient;
import com.swiftroute.notificationservice.config.NotificationRabbitConfig;
import com.swiftroute.notificationservice.service.FirebaseDriverPushSender;

import lombok.RequiredArgsConstructor;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "driver-push.enabled", havingValue = "true")
public class DriverAssignmentPushConsumer {
    private final ObjectMapper objectMapper;
    private final JdbcTemplate jdbc;
    private final DriverPushRegistrationClient registrations;
    private final FirebaseDriverPushSender sender;

    @RabbitListener(queues = NotificationRabbitConfig.DRIVER_PUSH_QUEUE,
            containerFactory = "retryingNotificationListenerFactory")
    @Transactional
    public void consume(Message message) {
        JsonNode payload;
        try {
            payload = objectMapper.readTree(message.getBody());
        } catch (JacksonException ex) {
            throw new AmqpRejectAndDontRequeueException("Invalid driver assignment event");
        }
        if (payload == null || !payload.isObject()) {
            throw new AmqpRejectAndDontRequeueException("Invalid driver assignment event");
        }

        String routingKey = message.getMessageProperties().getReceivedRoutingKey();
        boolean newPlan = "plan.dispatched".equals(routingKey);
        boolean addedOrder = "route.updated".equals(routingKey) && payload.path("order_added").asBoolean();
        if ((!newPlan && !addedOrder) || !"DISPATCHED".equals(payload.path("plan_status").asText())) {
            return;
        }
        UUID eventId = requireUuid(message.getMessageProperties().getMessageId());
        UUID tenantId = requireUuid(payload.path("tenant_id").asText());
        UUID userId = requireUuid(payload.path("driver_id").asText());
        int inserted = jdbc.update("""
                INSERT INTO processed_events(event_id, consumer_name)
                VALUES (?, 'driver-assignment-push') ON CONFLICT DO NOTHING
                """, eventId);
        if (inserted != 0) {
            String body = newPlan
                    ? "Bạn vừa được giao một tuyến. Mở SwiftRoute để xem đơn hàng."
                    : "Tuyến đang giao vừa có thêm đơn. Mở SwiftRoute để xem chi tiết.";
            registrations.findCurrent(tenantId, userId)
                    .ifPresent(id -> sender.send(id, eventId, userId, "Bạn có đơn giao mới", body));
        }
    }

    private static UUID requireUuid(String value) {
        try {
            return UUID.fromString(value != null ? value : "");
        } catch (IllegalArgumentException ex) {
            throw new AmqpRejectAndDontRequeueException("Invalid driver assignment event identifier");
        }
    }
}
