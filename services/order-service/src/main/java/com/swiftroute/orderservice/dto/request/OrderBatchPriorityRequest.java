package com.swiftroute.orderservice.dto.request;

import java.util.List;
import java.util.UUID;

import com.swiftroute.orderservice.entity.enums.OrderPriority;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record OrderBatchPriorityRequest(
        @NotEmpty @Size(max = OrderBatchRequest.MAX_ORDERS) List<@NotNull UUID> orderIds,
        @NotNull OrderPriority priority) {
}
