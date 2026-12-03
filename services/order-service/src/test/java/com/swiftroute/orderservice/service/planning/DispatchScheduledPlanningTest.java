package com.swiftroute.orderservice.service.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.client.RoutingEngineClient;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.LocationPoint;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.OrderedStop;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.PickupLocation;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.entity.enums.PlanTriggerType;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.TenantRepository;

class DispatchScheduledPlanningTest {
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void scheduledRunHonorsThePublishedPickupScope(boolean onePickup) {
        var tenants = mock(TenantRepository.class);
        var orders = mock(OrderRepository.class);
        var plans = mock(DispatchPlanRepository.class);
        var routing = mock(RoutingEngineClient.class);
        var eligibility = new PlanningEligibilityEvaluator(orders);
        var service = new DispatchOrchestrationService(tenants, orders, plans, null, null, routing,
                eligibility, null, null, null, new ObjectMapper());

        var tenant = Tenant.builder().id(UUID.randomUUID()).build();
        var firstPickup = PickupLocation.builder().id(UUID.randomUUID()).lat(10.8).lng(106.7).build();
        var secondPickup = PickupLocation.builder().id(UUID.randomUUID()).lat(10.9).lng(106.8).build();
        var first = Order.builder().id(UUID.randomUUID()).pickupLocation(firstPickup)
                .deliveryLat(10.81).deliveryLng(106.71).serviceDurationMinutes(8).build();
        var second = Order.builder().id(UUID.randomUUID()).pickupLocation(secondPickup)
                .deliveryLat(10.91).deliveryLng(106.81).serviceDurationMinutes(0).build();

        when(tenants.findById(tenant.getId())).thenReturn(Optional.of(tenant));
        when(orders.findAllByTenantIdAndStatus(tenant.getId(), OrderStatus.READY_FOR_DISPATCH))
                .thenReturn(List.of(first, second));
        when(plans.save(any(DispatchPlan.class))).thenAnswer(call -> call.getArgument(0));
        when(routing.optimizeBatch(any())).thenAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            assertThat(request.stops()).hasSize(1);
            var stop = request.stops().getFirst();
            var location = new LocationPoint(stop.location().lat(), stop.location().lng(), "");
            return Optional.of(new BatchOptimizationResponse("job", 1, 10,
                    List.of(new OrderedStop(1, stop.id(), location, 1, 2)), 0, ""));
        });

        var result = service.executeFlowCycle(tenant.getId(), PlanTriggerType.SCHEDULED,
                onePickup ? firstPickup.getId() : null);

        assertThat(result.outcome()).isEqualTo("PLANNED");
        int expectedPlans = onePickup ? 1 : 2;
        assertThat(result.eligibleOrders()).isEqualTo(expectedPlans);
        assertThat(result.plans()).hasSize(expectedPlans).allSatisfy(plan -> {
            assertThat(plan.getPlanStatus()).isEqualTo(PlanStatus.DRAFT);
            assertThat(plan.getTriggerType()).isEqualTo(PlanTriggerType.SCHEDULED);
        });
        var requests = ArgumentCaptor.forClass(BatchOptimizationRequest.class);
        verify(routing, times(expectedPlans)).optimizeBatch(requests.capture());
        assertThat(requests.getAllValues())
                .extracting(request -> request.stops().getFirst().serviceTime())
                .containsExactlyElementsOf(onePickup ? List.of(8.0) : List.of(8.0, 0.0));
        assertThat(first.getStatus()).isEqualTo(OrderStatus.PLANNED);
        assertThat(second.getStatus()).isEqualTo(onePickup ? OrderStatus.READY_FOR_DISPATCH : OrderStatus.PLANNED);
    }
}
