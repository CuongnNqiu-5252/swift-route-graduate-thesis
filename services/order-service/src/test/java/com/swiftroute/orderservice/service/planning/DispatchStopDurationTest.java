
package com.swiftroute.orderservice.service.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.client.RoutingEngineClient;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.LocationPoint;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.OrderedStop;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;

class DispatchStopDurationTest {
    @Test
    void refreshingDraftUsesStoredDurationsAndKeepsOrder() throws Exception {
        var routing = mock(RoutingEngineClient.class);
        var plans = mock(DispatchPlanRepository.class);
        var mapper = new ObjectMapper();
        var service = new DispatchOrchestrationService(null, null, plans, null, null, routing,
                null, null, null, null, mapper);
        var tenant = Tenant.builder().build();
        var draft = DispatchPlan.builder().tenant(tenant).planStatus(PlanStatus.DRAFT).build();
        var first = Order.builder().id(UUID.randomUUID()).recipientName("A")
                .deliveryLat(10.80).deliveryLng(106.65).serviceDurationMinutes(8).build();
        var second = Order.builder().id(UUID.randomUUID()).recipientName("B")
                .deliveryLat(10.81).deliveryLng(106.66).serviceDurationMinutes(0).build();
        draft.addOrder(first, 1);
        draft.addOrder(second, 2);

        when(routing.measureOrderedRoute(any())).thenAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            assertThat(request.stops()).extracting(BatchOptimizationRequest.StopItem::id)
                    .containsExactly(first.getId().toString(), second.getId().toString());
            assertThat(request.stops()).extracting(BatchOptimizationRequest.StopItem::serviceTime)
                    .containsExactly(8.0, 0.0);
            var stops = List.of(
                    new OrderedStop(1, first.getId().toString(), new LocationPoint(10.80, 106.65, ""), 1, 10),
                    new OrderedStop(2, second.getId().toString(), new LocationPoint(10.81, 106.66, ""), 2, 28));
            return Optional.of(new BatchOptimizationResponse("test", 2, 28, stops, 0, ""));
        });

        service.refreshBeforeDispatch(draft);

        assertThat(draft.getEstimatedDurationMinutes()).isEqualTo(28);
        assertThat(mapper.readTree(draft.getRouteWaypoints()).get(1).get("estimated_arrival_minutes").asInt())
                .isEqualTo(28);
        assertThat(draft.getOrdersInStopOrder()).containsExactly(first, second);
        verify(plans).saveAndFlush(draft);
    }
}

