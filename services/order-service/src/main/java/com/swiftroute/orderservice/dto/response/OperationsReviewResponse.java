package com.swiftroute.orderservice.dto.response;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** Tenant-scoped work awaiting an operations decision. */
public record OperationsReviewResponse(
        List<IncidentItem> incidents,
        List<ReturnItem> returns) {

    public record IncidentItem(
            UUID id,
            UUID orderId,
            String orderCode,
            UUID dispatchPlanId,
            UUID driverId,
            String incidentType,
            String status,
            String notes,
            Instant reportedAt) {

        public IncidentItem(UUID id, UUID orderId, String orderCode, String incidentType, String notes, Instant reportedAt) {
            this(id, orderId, orderCode, null, null, incidentType, "OPEN", notes, reportedAt);
        }
    }

    public record ReturnItem(
            UUID id,
            UUID orderId,
            String orderCode,
            String reason,
            String status,
            UUID driverId,
            Instant requestedAt) {}
}
