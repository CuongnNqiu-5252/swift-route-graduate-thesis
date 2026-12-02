package com.swiftroute.orderservice.service.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.client.RoutingEngineClient;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.LocationPoint;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.OrderedStop;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteInsertResponse;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.service.TrackingEmailService;

class DispatchInsertBeforeDispatchTest {
    private final Tenant tenant = Tenant.builder().id(UUID.randomUUID()).build();
    private final OrderRepository orders = mock(OrderRepository.class);
    private final DispatchPlanRepository plans = mock(DispatchPlanRepository.class);
    private final DeliveryTaskRepository tasks = mock(DeliveryTaskRepository.class);
    private final RoutingEngineClient routing = mock(RoutingEngineClient.class);
    private final TrackingEmailService emails = mock(TrackingEmailService.class);
    private final DispatchOrchestrationService service = new DispatchOrchestrationService(
            null, orders, plans, tasks, null, routing, null, null, null, emails, new ObjectMapper());

    @ParameterizedTest
    @EnumSource(value = PlanStatus.class, names = {"DRAFT", "APPROVED"})
    void insertsBeforeDispatchWithoutCreatingADeliveryTask(PlanStatus status) {
        var plan = route(status);
        var current = order();
        current.setStatus(OrderStatus.PLANNED);
        plan.addOrder(current, 1);
        var added = order();
        when(orders.findByIdAndTenantIdForUpdate(added.getId(), tenant.getId())).thenReturn(Optional.of(added));
        var location = new LocationPoint(10.1, 106.2, "Diem giao");
        var stops = List.of(new OrderedStop(1, added.getId().toString(), location, 1, 3, 0),
                new OrderedStop(2, current.getId().toString(), location, 2, 6, 0));
        when(routing.optimizeInsert(any())).thenReturn(Optional.of(new RouteInsertResponse(
                "insert", true, 0, 1, 3, 2, 6, stops, 0, "")));
        when(routing.measureOrderedRoute(any())).thenReturn(Optional.of(new BatchOptimizationResponse(
                "measure", 2, 6, stops, 0, "")));
        when(plans.saveAndFlush(plan)).thenReturn(plan);

        assertThat(service.insertOrderBeforeDispatch(tenant.getId(), plan.getId(), added.getId())).isSameAs(plan);
        assertThat(plan.getPlanStatus()).isEqualTo(status);
        assertThat(plan.getOrdersInStopOrder()).containsExactly(added, current);
        assertThat(added.getStatus()).isEqualTo(OrderStatus.PLANNED);
        assertThat(added.getAssignedDriverId()).isNull();
        verify(tasks, never()).save(any());
        verifyNoInteractions(emails);
    }

    @ParameterizedTest
    @EnumSource(value = PlanStatus.class, names = {"DISPATCHED", "COMPLETED"})
    void rejectsRoutesThatHaveAlreadyBeenDispatched(PlanStatus status) {
        var plan = route(status);
        assertThatThrownBy(() -> service.insertOrderBeforeDispatch(tenant.getId(), plan.getId(), UUID.randomUUID()))
                .isInstanceOfSatisfying(AppException.class,
                        error -> assertThat(error.getErrorCode()).isEqualTo(ErrorCode.INVALID_PLAN_STATUS));
        verifyNoInteractions(orders, routing);
    }

    @Test
    void reportsAnInfeasibleInsertionWithoutAttachingTheOrder() {
        var plan = route(PlanStatus.DRAFT);
        var added = order();
        when(orders.findByIdAndTenantIdForUpdate(added.getId(), tenant.getId())).thenReturn(Optional.of(added));
        when(routing.optimizeInsert(any())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.insertOrderBeforeDispatch(tenant.getId(), plan.getId(), added.getId()))
                .isInstanceOfSatisfying(AppException.class,
                        error -> assertThat(error.getErrorCode()).isEqualTo(ErrorCode.ROUTE_INSERT_NOT_FEASIBLE));
        assertThat(added.getPlanId()).isNull();
        verify(plans, never()).saveAndFlush(any());
    }

    private DispatchPlan route(PlanStatus status) {
        var plan = DispatchPlan.builder().id(UUID.randomUUID()).tenant(tenant).planStatus(status).build();
        when(plans.findByIdAndTenantId(plan.getId(), tenant.getId())).thenReturn(Optional.of(plan));
        return plan;
    }

    private Order order() {
        return Order.builder().id(UUID.randomUUID()).tenant(tenant)
                .pickupLat(10.0).pickupLng(106.0).deliveryLat(10.1).deliveryLng(106.2).build();
    }
}
