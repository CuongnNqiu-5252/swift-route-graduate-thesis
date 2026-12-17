package com.swiftroute.notificationservice.service;

import java.nio.charset.StandardCharsets;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

import jakarta.mail.internet.InternetAddress;
import lombok.RequiredArgsConstructor;

@Component
@RequiredArgsConstructor
public class EmailNotificationSender {
    private final JavaMailSender mailSender;

    @Value("${spring.mail.from:}")
    private String from;

    public void send(String recipient, String subject, String body) {
        requireAddresses(recipient);
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(recipient);
        message.setSubject(subject);
        message.setText(body);
        mailSender.send(message);
    }

    public void sendHtml(String recipient, String senderName, String subject, String body) {
        requireAddresses(recipient);
        mailSender.send(message -> {
            var helper = new MimeMessageHelper(message, StandardCharsets.UTF_8.name());
            var to = new InternetAddress(recipient, true);
            to.validate();
            if (to.isGroup()) {
                throw new IllegalArgumentException("A single email recipient is required");
            }
            helper.setTo(to);
            if (senderName == null || senderName.isBlank()) {
                helper.setFrom(from);
            } else {
                helper.setFrom(from, senderName);
            }
            helper.setSubject(subject);
            helper.setText(body, true);
        });
    }

    private void requireAddresses(String recipient) {
        if (recipient == null || recipient.isBlank()) {
            throw new IllegalArgumentException("Email recipient is required");
        }
        if (from == null || from.isBlank()) {
            throw new IllegalStateException("SMTP_FROM must be configured before email delivery is enabled");
        }
    }
}
