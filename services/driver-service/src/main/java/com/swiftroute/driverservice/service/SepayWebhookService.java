package com.swiftroute.driverservice.service;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.driverservice.dto.request.SepayWebhookPayload;
import com.swiftroute.driverservice.entity.DriverSettlement;
import com.swiftroute.driverservice.entity.SepayWebhookEvent;
import com.swiftroute.driverservice.entity.enums.SettlementStatus;
import com.swiftroute.driverservice.repository.DriverSettlementRepository;
import com.swiftroute.driverservice.repository.SepayWebhookEventRepository;

import lombok.extern.slf4j.Slf4j;

/**
 * Matches verified SePay bank transfer notifications against approved driver settlements
 * and automatically marks exact matches as PAID.
 */
@Service
@Slf4j
public class SepayWebhookService {

    private final DriverSettlementRepository settlements;
    private final SepayWebhookEventRepository webhookEvents;
    private final DriverEarningService earningService;
    private final Set<String> allowedTransferTypes;

    public SepayWebhookService(
            DriverSettlementRepository settlements,
            SepayWebhookEventRepository webhookEvents,
            DriverEarningService earningService,
            @Value("${sepay.allowed-transfer-types:out,in}") String allowedTypesConfig) {
        this.settlements = settlements;
        this.webhookEvents = webhookEvents;
        this.earningService = earningService;
        this.allowedTransferTypes = Arrays.stream((allowedTypesConfig == null ? "out,in" : allowedTypesConfig).split(","))
                .map(item -> item.trim().toLowerCase(Locale.ROOT))
                .filter(item -> !item.isEmpty())
                .collect(Collectors.toSet());
    }

    @Transactional
    public Map<String, Object> process(SepayWebhookPayload payload) {
        if (payload.id() != null && webhookEvents.existsBySepayTransactionId(payload.id())) {
            return response("DUPLICATE", null);
        }

        String transferType = payload.transferType() == null
                ? ""
                : payload.transferType().trim().toLowerCase(Locale.ROOT);
        BigDecimal transferAmount = payload.transferAmount() == null ? BigDecimal.ZERO : payload.transferAmount();
        String combinedText = joinSearchText(payload.code(), payload.content(), payload.description());

        if (!allowedTransferTypes.contains(transferType)) {
            recordEvent(payload, transferType, transferAmount, combinedText, null, "IGNORED_TYPE");
            return response("IGNORED_TYPE", null);
        }

        List<DriverSettlement> approved = settlements.findByStatusOrderByCreatedAtDesc(SettlementStatus.APPROVED);
        List<DriverSettlement> codeMatched = approved.stream()
                .filter(settlement -> matchesSettlementCode(combinedText, settlement))
                .toList();

        if (codeMatched.isEmpty()) {
            recordEvent(payload, transferType, transferAmount, combinedText, null, "UNMATCHED");
            return response("UNMATCHED", null);
        }

        List<DriverSettlement> exactMatches = codeMatched.stream()
                .filter(settlement -> payload.transferAmount() != null
                        && settlement.getTotalAmount() != null
                        && settlement.getTotalAmount().compareTo(payload.transferAmount()) == 0)
                .toList();

        if (exactMatches.isEmpty()) {
            recordEvent(payload, transferType, transferAmount, combinedText, null, "AMOUNT_MISMATCH");
            log.warn("SePay webhook transaction {} matched code but amount {} did not match approved settlements",
                    payload.id(), payload.transferAmount());
            return response("AMOUNT_MISMATCH", null);
        }

        if (exactMatches.size() > 1) {
            recordEvent(payload, transferType, transferAmount, combinedText, null, "AMBIGUOUS");
            log.warn("SePay webhook transaction {} matched multiple settlements ({}), skipping auto-pay",
                    payload.id(), exactMatches.size());
            return response("AMBIGUOUS", null);
        }

        DriverSettlement matched = exactMatches.getFirst();
        String paymentReference = buildPaymentReference(payload);
        earningService.markPaid(matched.getTenantId(), matched.getId(), null, paymentReference);
        recordEvent(payload, transferType, transferAmount, combinedText, matched.getId(), "MATCHED");
        log.info("Auto-paid settlement {} from SePay transaction {} (ref={})",
                matched.getId(), payload.id(), paymentReference);
        return response("MATCHED", matched.getId().toString());
    }

    private static boolean matchesSettlementCode(String normalizedText, DriverSettlement settlement) {
        if (normalizedText.isEmpty() || settlement.getId() == null) {
            return false;
        }
        String fullHex = settlement.getId().toString().replace("-", "").toUpperCase(Locale.ROOT);
        if (normalizedText.contains(fullHex)) {
            return true;
        }
        if (fullHex.length() < 6) {
            return false;
        }
        String shortSuffix = fullHex.substring(fullHex.length() - 6);
        Pattern pattern = Pattern.compile("(?<![A-Z0-9])" + Pattern.quote(shortSuffix) + "(?![A-Z0-9])");
        return pattern.matcher(normalizedText).find();
    }

    private static String joinSearchText(String code, String content, String description) {
        String raw = String.join(" ",
                code != null ? code : "",
                content != null ? content : "",
                description != null ? description : "").trim();
        if (raw.isEmpty()) {
            return "";
        }
        String normalized = Normalizer.normalize(raw, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .replace('đ', 'd')
                .replace('Đ', 'D')
                .toUpperCase(Locale.ROOT);
        return normalized.replaceAll("\\s+", " ").trim();
    }

    private static String buildPaymentReference(SepayWebhookPayload payload) {
        String rawRef = payload.referenceCode() != null && !payload.referenceCode().isBlank()
                ? payload.referenceCode().trim()
                : String.valueOf(payload.id() != null ? payload.id() : "TX");
        String formatted = rawRef.toUpperCase(Locale.ROOT).startsWith("SEPAY") ? rawRef : "SEPAY-" + rawRef;
        return formatted.length() > 120 ? formatted.substring(0, 120) : formatted;
    }

    private void recordEvent(
            SepayWebhookPayload payload,
            String transferType,
            BigDecimal transferAmount,
            String content,
            java.util.UUID settlementId,
            String status) {
        if (payload.id() == null) {
            return;
        }
        webhookEvents.save(SepayWebhookEvent.builder()
                .sepayTransactionId(payload.id())
                .referenceCode(payload.referenceCode())
                .gateway(payload.gateway())
                .accountNumber(payload.accountNumber())
                .transferType(transferType.isEmpty() ? "unknown" : transferType)
                .transferAmount(transferAmount)
                .content(content.isEmpty() ? payload.content() : content)
                .matchedSettlementId(settlementId)
                .processingStatus(status)
                .build());
    }

    private static Map<String, Object> response(String status, String settlementId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", true);
        body.put("status", status);
        if (settlementId != null) {
            body.put("settlement_id", settlementId);
        }
        return body;
    }
}
