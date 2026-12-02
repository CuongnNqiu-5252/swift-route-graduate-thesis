package com.swiftroute.notificationservice.service;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.AndroidConfig;
import com.google.firebase.messaging.AndroidNotification;
import com.google.firebase.messaging.ApnsConfig;
import com.google.firebase.messaging.Aps;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.FirebaseMessagingException;
import com.google.firebase.messaging.Message;
import com.google.firebase.messaging.Notification;
import com.google.firebase.messaging.WebpushConfig;
import com.google.firebase.messaging.WebpushNotification;

import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;

@Component
@Slf4j
@ConditionalOnProperty(name = "driver-push.enabled", havingValue = "true")
public class FirebaseDriverPushSender {
    private static final Duration DELIVERY_WINDOW = Duration.ofMinutes(15);

    private final FirebaseApp app;
    private final FirebaseMessaging messaging;

    FirebaseDriverPushSender() throws IOException {
        var options = FirebaseOptions.builder()
                .setCredentials(GoogleCredentials.getApplicationDefault())
                .setConnectTimeout(3_000)
                .setReadTimeout(5_000)
                .build();
        app = FirebaseApp.initializeApp(options, "driver-push");
        messaging = FirebaseMessaging.getInstance(app);
    }

    public void send(String installationId, UUID eventId, UUID userId, String title, String body) {
        String tag = eventId.toString();
        var message = Message.builder()
                .setFid(installationId)
                .setNotification(Notification.builder().setTitle(title).setBody(body).build())
                .putData("type", "driver_assignment")
                .putData("user_id", userId.toString())
                .setAndroidConfig(AndroidConfig.builder()
                        .setPriority(AndroidConfig.Priority.HIGH)
                        .setTtl(DELIVERY_WINDOW.toMillis())
                        .setNotification(AndroidNotification.builder()
                                .setChannelId("driver_assignments").setTag(tag).setDefaultSound(true).build())
                        .build())
                .setApnsConfig(ApnsConfig.builder()
                        .putHeader("apns-collapse-id", tag)
                        .putHeader("apns-expiration", Long.toString(Instant.now().plus(DELIVERY_WINDOW).getEpochSecond()))
                        .setAps(Aps.builder().setSound("default").build())
                        .build())
                .setWebpushConfig(WebpushConfig.builder()
                        .putHeader("TTL", Long.toString(DELIVERY_WINDOW.toSeconds()))
                        .setNotification(WebpushNotification.builder().setTag("driver-assignment-" + tag).build())
                        .build())
                .build();
        try {
            messaging.send(message);
        } catch (FirebaseMessagingException ex) {
            var code = ex.getMessagingErrorCode();
            if (code != null) {
                switch (code) {
                    case UNREGISTERED -> {
                        log.info("Firebase installation is no longer registered for assignment event {}", eventId);
                        return;
                    }
                    case INVALID_ARGUMENT, SENDER_ID_MISMATCH, THIRD_PARTY_AUTH_ERROR ->
                        throw new AmqpRejectAndDontRequeueException("FCM rejected assignment push: " + code);
                    default -> { }
                }
            }
            throw new IllegalStateException("FCM assignment push failed: " + (code != null ? code : ex.getErrorCode()));
        }
    }

    @PreDestroy
    void close() {
        app.delete();
    }
}
