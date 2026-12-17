package com.swiftroute.notificationservice.consumer;

import java.util.logging.Logger;

import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.notificationservice.config.NotificationRabbitConfig;
import com.swiftroute.notificationservice.event.TrackingEmailRequestedEvent;
import com.swiftroute.notificationservice.service.EmailNotificationSender;

import lombok.RequiredArgsConstructor;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Component
@RequiredArgsConstructor
public class TrackingEmailConsumer {

    private final ObjectMapper objectMapper;
    private final JdbcTemplate jdbc;
    private final EmailNotificationSender emailSender;
    private static final Logger LOGGER = Logger.getLogger(TrackingEmailConsumer.class.getName());

    @RabbitListener(queues = NotificationRabbitConfig.TRACKING_EMAIL_QUEUE, containerFactory = "retryingNotificationListenerFactory")
    @Transactional
    public void consume(Message message) {
        TrackingEmailRequestedEvent event;
        try {
            event = objectMapper.readValue(message.getBody(), TrackingEmailRequestedEvent.class);
        } catch (JacksonException ex) {
            throw new AmqpRejectAndDontRequeueException("Invalid tracking email event");
        }
        String messageId = message.getMessageProperties().getMessageId();
        if (event == null || event.eventId() == null || event.tenantId() == null || event.orderId() == null
                || (messageId != null && !messageId.equals(event.eventId().toString()))
                || isBlank(event.recipientEmail()) || isBlank(event.subject()) || isBlank(event.body())) {
            throw new AmqpRejectAndDontRequeueException("Invalid tracking email event");
        }
        int inserted = jdbc.update("""
                INSERT INTO processed_events(event_id, consumer_name)
                VALUES (?, 'tracking-email') ON CONFLICT DO NOTHING
                """, event.eventId());
        if (inserted != 0) {
            emailSender.sendHtml(event.recipientEmail(), event.senderName(), event.subject(), event.body());
            LOGGER.info("message has been sent");
        }
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
