package com.swiftroute.driverservice.service;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Locale;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Verifies SePay HMAC-SHA256 webhook signatures using the raw request bytes
 * and X-SePay-Timestamp anti-replay header.
 */
@Service
public class SepaySignatureVerifier {

    private static final String HMAC_SHA256 = "HmacSHA256";
    private static final HexFormat HEX = HexFormat.of();

    private final String webhookSecret;
    private final long maxTimestampDriftSeconds;

    public SepaySignatureVerifier(
            @Value("${sepay.webhook-secret:}") String webhookSecret,
            @Value("${sepay.max-timestamp-drift-seconds:300}") long maxTimestampDriftSeconds) {
        this.webhookSecret = webhookSecret == null ? "" : webhookSecret.trim();
        this.maxTimestampDriftSeconds = Math.max(30L, maxTimestampDriftSeconds);
    }

    public boolean verify(byte[] rawBody, String signatureHeader, String timestampHeader) {
        if (webhookSecret.isEmpty() || signatureHeader == null || signatureHeader.isBlank() || rawBody == null) {
            return false;
        }

        String normalized = signatureHeader.trim();
        if (normalized.toLowerCase(Locale.ROOT).startsWith("sha256=")) {
            normalized = normalized.substring(7).trim();
        }
        if (normalized.isEmpty()) {
            return false;
        }
        String incomingHex = normalized.toLowerCase(Locale.ROOT);

        byte[] signedBytes;
        if (timestampHeader != null && !timestampHeader.isBlank()) {
            String tsText = timestampHeader.trim();
            long timestampSeconds;
            try {
                timestampSeconds = Long.parseLong(tsText);
            } catch (NumberFormatException ex) {
                return false;
            }
            if (timestampSeconds > 1_000_000_000_000L) {
                timestampSeconds /= 1000L;
            }
            long drift = Math.abs(Instant.now().getEpochSecond() - timestampSeconds);
            if (drift > maxTimestampDriftSeconds) {
                return false;
            }
            byte[] prefix = (tsText + ".").getBytes(StandardCharsets.UTF_8);
            signedBytes = new byte[prefix.length + rawBody.length];
            System.arraycopy(prefix, 0, signedBytes, 0, prefix.length);
            System.arraycopy(rawBody, 0, signedBytes, prefix.length, rawBody.length);
        } else {
            signedBytes = rawBody;
        }

        String computedHex = hmacSha256Hex(webhookSecret.getBytes(StandardCharsets.UTF_8), signedBytes);
        return MessageDigest.isEqual(
                computedHex.getBytes(StandardCharsets.US_ASCII),
                incomingHex.getBytes(StandardCharsets.US_ASCII));
    }

    private static String hmacSha256Hex(byte[] secret, byte[] data) {
        try {
            Mac mac = Mac.getInstance(HMAC_SHA256);
            mac.init(new SecretKeySpec(secret, HMAC_SHA256));
            return HEX.formatHex(mac.doFinal(data));
        } catch (NoSuchAlgorithmException | InvalidKeyException ex) {
            throw new IllegalStateException("Unable to compute HMAC-SHA256 signature", ex);
        }
    }
}
