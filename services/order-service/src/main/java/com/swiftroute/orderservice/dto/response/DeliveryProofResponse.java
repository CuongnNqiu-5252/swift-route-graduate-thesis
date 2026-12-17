package com.swiftroute.orderservice.dto.response;

import java.time.Instant;
import java.util.UUID;

import com.swiftroute.orderservice.entity.DeliveryAttempt;

public record DeliveryProofResponse(UUID attemptId, Integer attemptNumber, String outcome, String actualRecipientName,
        boolean hasSignature, String photoUrl, String notes, Instant confirmedAt,
        Double latitude, Double longitude, UUID confirmedBy) {

    public static DeliveryProofResponse from(DeliveryAttempt attempt) {
        return new DeliveryProofResponse(attempt.getId(), attempt.getAttemptNumber(), attempt.getOutcome(),
                attempt.getActualRecipientName(), attempt.getSignaturePublicId() != null,
                attempt.getProofUrl(), attempt.getNotes(), attempt.getCompletedAt(),
                attempt.getLat(), attempt.getLng(), attempt.getCompletedBy());
    }
}
