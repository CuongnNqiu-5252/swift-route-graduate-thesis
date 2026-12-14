package com.swiftroute.orderservice.dto.request;

import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record OrderBatchRequest(
        @NotEmpty @Size(max = MAX_ORDERS) List<@NotNull UUID> orderIds) {

    public static final int MAX_ORDERS = 200;
}
