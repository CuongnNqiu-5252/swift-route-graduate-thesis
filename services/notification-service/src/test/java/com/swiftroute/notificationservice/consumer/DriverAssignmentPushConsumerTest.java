package com.swiftroute.notificationservice.consumer;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.jdbc.core.JdbcTemplate;

import com.swiftroute.notificationservice.client.DriverPushRegistrationClient;
import com.swiftroute.notificationservice.service.FirebaseDriverPushSender;

import tools.jackson.databind.json.JsonMapper;

class DriverAssignmentPushConsumerTest {
    private final UUID eventId = UUID.randomUUID();
    private final UUID tenantId = UUID.randomUUID();
    private final UUID driverUserId = UUID.randomUUID();
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final DriverPushRegistrationClient registrations = mock(DriverPushRegistrationClient.class);
    private final FirebaseDriverPushSender sender = mock(FirebaseDriverPushSender.class);
    private final DriverAssignmentPushConsumer consumer =
            new DriverAssignmentPushConsumer(JsonMapper.builder().build(), jdbc, registrations, sender);

    @Test
    void dispatchSendsToTheAssignedDriverOnce() {
        when(jdbc.update(anyString(), eq(eventId))).thenReturn(1, 0);
        when(registrations.findCurrent(tenantId, driverUserId)).thenReturn(Optional.of("test-installation"));
        Message event = event("plan.dispatched", "DISPATCHED", false);

        consumer.consume(event);
        consumer.consume(event);

        verify(registrations).findCurrent(tenantId, driverUserId);
        verify(sender).send(eq("test-installation"), eq(eventId), eq(driverUserId),
                eq("Bạn có đơn giao mới"), anyString());
    }

    @Test
    void additionToADispatchedRouteSendsPush() {
        when(jdbc.update(anyString(), eq(eventId))).thenReturn(1);
        when(registrations.findCurrent(tenantId, driverUserId)).thenReturn(Optional.of("test-installation"));

        consumer.consume(event("route.updated", "DISPATCHED", true));

        verify(sender).send(eq("test-installation"), eq(eventId), eq(driverUserId), anyString(),
                eq("Tuyến đang giao vừa có thêm đơn. Mở SwiftRoute để xem chi tiết."));
    }

    @Test
    void editsAndDraftAdditionsDoNotSendPush() {
        consumer.consume(event("route.updated", "DISPATCHED", false));
        consumer.consume(event("route.updated", "DRAFT", true));

        verifyNoInteractions(jdbc, registrations, sender);
    }

    @Test
    void driverWithoutARegistrationDoesNotSendPush() {
        when(jdbc.update(anyString(), eq(eventId))).thenReturn(1);
        when(registrations.findCurrent(tenantId, driverUserId)).thenReturn(Optional.empty());

        consumer.consume(event("plan.dispatched", "DISPATCHED", false));

        verifyNoInteractions(sender);
    }

    private Message event(String routingKey, String status, boolean orderAdded) {
        var properties = new MessageProperties();
        properties.setMessageId(eventId.toString());
        properties.setReceivedRoutingKey(routingKey);
        String payload = """
                {"tenant_id":"%s","driver_id":"%s","plan_status":"%s","order_added":%s}
                """.formatted(tenantId, driverUserId, status, orderAdded);
        return new Message(payload.getBytes(StandardCharsets.UTF_8), properties);
    }
}
