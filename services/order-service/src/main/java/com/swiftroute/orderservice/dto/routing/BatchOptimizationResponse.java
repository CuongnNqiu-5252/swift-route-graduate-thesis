package com.swiftroute.orderservice.dto.routing;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * Response body for batched optimization and ordered route measurement.
 * Fields must match the Python BatchOptimizationResponse schema exactly.
 */
public record BatchOptimizationResponse(
        @JsonProperty("job_id") String jobId,
        @JsonProperty("total_distance_km") double totalDistanceKm,
        @JsonProperty("total_duration_minutes") double totalDurationMinutes,
        @JsonProperty("ordered_stops") List<OrderedStop> orderedStops,
        @JsonProperty("vehicle_routes") List<VehicleRoute> vehicleRoutes,
        @JsonProperty("execution_time_ms") double executionTimeMs,
        @JsonProperty("timestamp") String timestamp
) {

    public BatchOptimizationResponse(
            String jobId,
            double totalDistanceKm,
            double totalDurationMinutes,
            List<OrderedStop> orderedStops,
            double executionTimeMs,
            String timestamp
    ) {
        this(jobId,  totalDistanceKm, totalDurationMinutes, orderedStops, List.of(), executionTimeMs, timestamp);
    }

    public record VehicleRoute(
            @JsonProperty("vehicle_index") int vehicleIndex,
            @JsonProperty("total_distance_km") double totalDistanceKm,
            @JsonProperty("total_duration_minutes") double totalDurationMinutes,
            @JsonProperty("total_load_kg") double totalLoadKg,
            @JsonProperty("ordered_stops") List<OrderedStop> orderedStops
    ) {}

    public record OrderedStop(
            @JsonProperty("stop_index") int stopIndex,
            @JsonProperty("stop_id") String stopId,
            @JsonProperty("location") LocationPoint location,
            @JsonProperty("cumulative_distance_km") double cumulativeDistanceKm,
            @JsonProperty("estimated_arrival_minutes") double estimatedArrivalMinutes,
            @JsonProperty("late_by_minutes") int lateByMinutes,
            @JsonInclude(JsonInclude.Include.NON_NULL) @JsonProperty("inbound_polyline") String inboundPolyline
    ) {
        public OrderedStop(int stopIndex, String stopId, LocationPoint location,
                double cumulativeDistanceKm, double estimatedArrivalMinutes, int lateByMinutes) {
            this(stopIndex, stopId, location, cumulativeDistanceKm, estimatedArrivalMinutes, lateByMinutes, null);
        }

        public OrderedStop(int stopIndex, String stopId, LocationPoint location,
                double cumulativeDistanceKm, double estimatedArrivalMinutes) {
            this(stopIndex, stopId, location, cumulativeDistanceKm, estimatedArrivalMinutes, 0);
        }
    }

    public record LocationPoint(
            @JsonProperty("lat") double lat,
            @JsonProperty("lng") double lng,
            @JsonProperty("address") String address
    ) {}
}

