package com.swiftroute.orderservice.dto.request;

import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.Map;

import tools.jackson.databind.annotation.JsonDeserialize;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.entity.enums.PackageCategory;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/**
 * DTO for creating a new delivery waybill (Vận đơn giao hàng).
 *
 * For SaaS Delivery Operations, no product catalog SKU or customer account is
 * required.
 * An order directly captures sender, recipient, parcel specs, and time window.
 */
public record CreateOrderRequest(

        // External reference
        @Size(max = 100) String externalOrderCode,
        @Min(0) @JsonDeserialize(using = ServiceDurationDeserializer.class) Integer serviceDurationMinutes,
        // Sender information (Optional: defaults to pickupLocation contact or tenant)
        @Size(max = 100) String senderName,
        @Size(max = 50) String senderPhone,

        // Recipient information (Required for physical parcel delivery)
        @NotBlank(message = "Tên người nhận không được để trống") @Size(max = 100) String recipientName,

        @NotBlank(message = "Số điện thoại người nhận không được để trống") @Size(max = 50) String recipientPhone,

        @Email(message = "Email người nhận không hợp lệ") @Size(max = 255) String recipientEmail,

        // Pickup point
        UUID pickupLocationId,
        Double pickupLat,
        Double pickupLng,
        @Size(max = 500) String pickupAddress,

        // Delivery point
        @NotNull(message = "Vĩ độ điểm giao không được để trống") @DecimalMin("-90.0") @DecimalMax("90.0") Double deliveryLat,
        @NotNull(message = "Kinh độ điểm giao không được để trống") @DecimalMin("-180.0") @DecimalMax("180.0") Double deliveryLng,
        @NotBlank(message = "Địa chỉ điểm giao không được để trống") @Size(max = 500) String deliveryAddress,

        // Allowed delivery window (UTC ISO-8601 OffsetDateTime)
        OffsetDateTime timeWindowStart,
        OffsetDateTime timeWindowEnd,

        // Parcel specs
        @NotNull(message = "Khối lượng bưu kiện không được để trống") @Positive(message = "Khối lượng phải lớn hơn 0") Double weightKg,
        PackageCategory packageCategory,
        @Size(max = 500) String packageDescription,
        @Size(max = 500) String notes,
        OrderPriority priority,
        Map<String, Object> customFields) {

    public CreateOrderRequest(String externalOrderCode, Integer serviceDurationMinutes, String senderName,
            String senderPhone, String recipientName, String recipientPhone, String recipientEmail,
            UUID pickupLocationId, Double pickupLat, Double pickupLng, String pickupAddress,
            Double deliveryLat, Double deliveryLng, String deliveryAddress, OffsetDateTime timeWindowStart,
            OffsetDateTime timeWindowEnd, Double weightKg, PackageCategory packageCategory,
            String packageDescription, String notes, OrderPriority priority) {
        this(externalOrderCode, serviceDurationMinutes, senderName, senderPhone, recipientName, recipientPhone,
                recipientEmail, pickupLocationId, pickupLat, pickupLng, pickupAddress, deliveryLat, deliveryLng,
                deliveryAddress, timeWindowStart, timeWindowEnd, weightKg, packageCategory, packageDescription,
                notes, priority, null);
    }

    public boolean hasValidTimeWindow() {
        if (timeWindowStart == null || timeWindowEnd == null) {
            return timeWindowStart == null && timeWindowEnd == null;
        }
        return timeWindowEnd.isAfter(timeWindowStart);
    }

    public CreateOrderRequest {
        if (priority == null) {
            priority = OrderPriority.NORMAL;
        }
        if (packageCategory == null) {
            packageCategory = PackageCategory.PARCEL;
        }
    }
}
