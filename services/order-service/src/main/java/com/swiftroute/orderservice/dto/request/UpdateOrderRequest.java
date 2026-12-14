package com.swiftroute.orderservice.dto.request;

import java.time.OffsetDateTime;
import java.util.Map;

import tools.jackson.databind.annotation.JsonDeserialize;
import com.swiftroute.orderservice.entity.enums.OrderPriority;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/**
 * DTO for partial updates to an order (PATCH /api/orders/{orderId})
 * while the order is still in READY_FOR_DISPATCH or PLANNED state.
 * Only non-null fields are applied.
 */
public record UpdateOrderRequest(
                @Size(max = 100) String externalOrderCode,
                @Size(max = 100) String recipientName,
                @Size(max = 50) String recipientPhone,
                @Email(message = "Email người nhận không hợp lệ") @Size(max = 255) String recipientEmail,
                @Min(0) @JsonDeserialize(using = ServiceDurationDeserializer.class) Integer serviceDurationMinutes,
                OffsetDateTime timeWindowStart,
                OffsetDateTime timeWindowEnd,
                @Positive(message = "Khối lượng phải lớn hơn 0") Double weightKg,
                @Size(max = 500) String packageDescription,
                @Size(max = 500) String notes,
                OrderPriority priority,
                Boolean clearTimeWindow,
                Map<String, Object> customFields,
                String deliveryAddress,
                Double deliveryLat,
                Double deliveryLng) {

    public UpdateOrderRequest(String externalOrderCode, String recipientName, String recipientPhone,
            String recipientEmail, Integer serviceDurationMinutes, OffsetDateTime timeWindowStart,
            OffsetDateTime timeWindowEnd, Double weightKg, String packageDescription, String notes,
            OrderPriority priority, Boolean clearTimeWindow, Map<String, Object> customFields) {
        this(externalOrderCode, recipientName, recipientPhone, recipientEmail, serviceDurationMinutes,
                timeWindowStart, timeWindowEnd, weightKg, packageDescription, notes, priority, clearTimeWindow,
                customFields, null, null, null);
    }

    public UpdateOrderRequest(String externalOrderCode, String recipientName, String recipientPhone,
            String recipientEmail, Integer serviceDurationMinutes, OffsetDateTime timeWindowStart,
            OffsetDateTime timeWindowEnd, Double weightKg, String packageDescription, String notes,
            OrderPriority priority, Boolean clearTimeWindow) {
        this(externalOrderCode, recipientName, recipientPhone, recipientEmail, serviceDurationMinutes,
                timeWindowStart, timeWindowEnd, weightKg, packageDescription, notes, priority, clearTimeWindow, null);
    }
}
