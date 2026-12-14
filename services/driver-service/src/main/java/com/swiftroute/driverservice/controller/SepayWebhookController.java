package com.swiftroute.driverservice.controller;

import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.driverservice.dto.request.SepayWebhookPayload;
import com.swiftroute.driverservice.service.SepaySignatureVerifier;
import com.swiftroute.driverservice.service.SepayWebhookService;

import io.swagger.v3.oas.annotations.Operation;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@RestController
@RequestMapping("/api/webhooks/sepay")
@RequiredArgsConstructor
@Slf4j
public class SepayWebhookController {

    private static final ObjectMapper PAYLOAD_MAPPER = new ObjectMapper();

    private final SepaySignatureVerifier signatureVerifier;
    private final SepayWebhookService webhookService;

    @Operation(summary = "Receive SePay bank transfer webhook to auto-confirm driver settlements")
    @PostMapping
    public ResponseEntity<Map<String, Object>> receiveWebhook(
            @RequestBody byte[] rawBody,
            @RequestHeader(value = "X-SePay-Signature", required = false) String signature,
            @RequestHeader(value = "X-SePay-Timestamp", required = false) String timestamp) {
        if (!signatureVerifier.verify(rawBody, signature, timestamp)) {
            log.warn("Rejected SePay webhook due to missing or invalid HMAC-SHA256 signature");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("success", false, "message", "Invalid webhook signature"));
        }

        SepayWebhookPayload payload;
        try {
            payload = PAYLOAD_MAPPER.readValue(rawBody, SepayWebhookPayload.class);
        } catch (Exception ex) {
            log.warn("Rejected SePay webhook with malformed JSON payload: {}", ex.getMessage());
            return ResponseEntity.badRequest()
                    .body(Map.of("success", false, "message", "Invalid webhook payload"));
        }

        return ResponseEntity.ok(webhookService.process(payload));
    }
}
