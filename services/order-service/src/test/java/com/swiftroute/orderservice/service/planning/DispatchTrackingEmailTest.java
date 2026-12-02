package com.swiftroute.orderservice.service.planning;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.entity.DeliveryTask;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.service.DeliveryExecutionService;
import com.swiftroute.orderservice.service.TrackingEmailService;

class DispatchTrackingEmailTest {
    @Test
    void actualDispatchEnqueuesEmailAndReplayDoesNot() {
        var plans = mock(DispatchPlanRepository.class);
        var orders = mock(OrderRepository.class);
        var trackingEmails = mock(TrackingEmailService.class);
        var execution = mock(DeliveryExecutionService.class);
        var tenant = Tenant.builder().id(UUID.randomUUID()).build();
        UUID driverId = UUID.randomUUID();
        var order = Order.builder().id(UUID.randomUUID()).tenant(tenant).status(OrderStatus.PLANNED).build();
        var plan = DispatchPlan.builder().id(UUID.randomUUID()).tenant(tenant).driverId(driverId).build();
        plan.addOrder(order, 1);
        plan.approve(null);
        when(plans.save(plan)).thenReturn(plan);
        when(execution.assign(order, driverId)).thenReturn(DeliveryTask.builder().build());
        var service = new DispatchOrchestrationService(null, orders, plans, mock(DeliveryTaskRepository.class),
                mock(OutboxEventRepository.class), null, null, null, execution, trackingEmails, new ObjectMapper());

        service.dispatchPlan(plan);
        assertThatThrownBy(() -> service.dispatchPlan(plan)).isInstanceOf(AppException.class);
        verify(trackingEmails).enqueueTrackingEmails(plan.getOrders(), TrackingEmailTrigger.ON_DISPATCH);
    }
}
