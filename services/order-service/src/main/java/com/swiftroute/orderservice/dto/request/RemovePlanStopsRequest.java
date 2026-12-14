package com.swiftroute.orderservice.dto.request;

import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonProperty;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;

public record RemovePlanStopsRequest(@NotEmpty List<@NotNull @Valid PlanStops> plans) {
    public record PlanStops(
            @JsonProperty("plan_id") @NotNull UUID planId,
            @JsonProperty("expected_version") @NotNull @PositiveOrZero Long expectedVersion,
            @JsonProperty("order_ids") @NotEmpty List<@NotNull UUID> orderIds) {
    }
}
