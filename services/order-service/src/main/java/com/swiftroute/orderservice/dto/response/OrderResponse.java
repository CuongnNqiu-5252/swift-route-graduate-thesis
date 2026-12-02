package com.swiftroute.orderservice.dto.response;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.List;
import java.util.Map;
import com.swiftroute.orderservice.entity.TenantCustomField;

import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PackageCategory;

/**
 * DTO trả về thông tin vận đơn giao hàng (Delivery Waybill) cho
 * Frontend/Client.
 */
public record OrderResponse(
        UUID orderId,
        String orderCode,
        UUID tenantId,
        Integer serviceDurationMinutes,
        String tenantName,
        String externalOrderCode,
        String trackingToken,
        String senderName,
        String senderPhone,
        String recipientName,
        String recipientPhone,
        String recipientEmail,
        UUID pickupLocationId,
        String pickupLocationName,
        Double pickupLat,
        Double pickupLng,
        String pickupAddress,
        Double deliveryLat,
        Double deliveryLng,
        String deliveryAddress,
        OffsetDateTime timeWindowStart,
        OffsetDateTime timeWindowEnd,
        Double weightKg,
        OrderPriority priority,
        OrderStatus status,
        PackageCategory packageCategory,
        String packageDescription,
        String notes,
        BigDecimal totalAmount,
        UUID assignedDriverId,
        UUID dispatchPlanId,
        Instant createdAt,
        Instant updatedAt,
        Map<String, Object> customFields,
        List<TenantCustomField> customFieldDefinitions) {

    public static OrderResponse fromEntity(Order order) {
        return fromEntity(order, List.of());
    }

    public static OrderResponse fromEntity(Order order, List<TenantCustomField> fields) {
        if (order == null)
            return null;
        return new OrderResponse(
                order.getId(),
                order.getOrderCode(),
                order.getTenant() != null ? order.getTenant().getId() : null,
                order.effectiveServiceDurationMinutes(),
                order.getTenant() != null ? order.getTenant().getBusinessName() : null,
                order.getExternalOrderCode(),
                order.getTrackingToken(),
                order.getSenderName(),
                order.getSenderPhone(),
                order.getRecipientName(),
                order.getRecipientPhone(),
                order.getRecipientEmail(),
                order.getPickupLocation() != null ? order.getPickupLocation().getId() : null,
                order.getPickupLocation() != null ? order.getPickupLocation().getName() : null,
                order.getPickupLat(),
                order.getPickupLng(),
                order.getPickupAddress(),
                order.getDeliveryLat(),
                order.getDeliveryLng(),
                order.getDeliveryAddress(),
                order.getTimeWindowStart(),
                order.getTimeWindowEnd(),
                order.getWeightKg(),
                order.getPriority(),
                order.getStatus(),
                order.getPackageCategory(),
                order.getPackageDescription(),
                order.getNotes(),
                order.getTotalAmount(),
                order.getAssignedDriverId(),
                order.getPlanId(),
                order.getCreatedAt(),
                order.getUpdatedAt(),
                order.getCustomFields(),
                fields.stream().filter(field -> field.isActive()
                        || order.getCustomFields().containsKey(field.getId().toString())).toList());
    }
}
