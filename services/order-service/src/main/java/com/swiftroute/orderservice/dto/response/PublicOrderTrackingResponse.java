package com.swiftroute.orderservice.dto.response;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;

import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PackageCategory;

import lombok.Builder;

/**
 * Customer-safe public order tracking projection with PII masking and zero
 * internal UUID exposure.
 */
@Builder

public record PublicOrderTrackingResponse(
                String trackingToken,
                String orderCode,
                String carrierName,
                OrderStatus status,
                int progressStep,
                String maskedSenderName,
                String maskedPickupArea,
                String maskedRecipientName,
                String maskedRecipientPhone,
                String maskedDeliveryArea,
                PackageCategory packageCategory,
                String packageDescription,
                Double weightKg,
                OffsetDateTime timeWindowStart,
                OffsetDateTime timeWindowEnd,
                String latestProofUrl,
                Instant createdAt,
                Instant estimatedArrivalAt,
                LocationResponse pickupPosition,
                LocationResponse stopPosition,
                boolean liveTrackingActive,
                boolean discloseEta,
                PublicDriverLocationResponse driverPosition,

                Instant updatedAt,
                List<PublicTrackingMilestoneResponse> milestones) {
}
