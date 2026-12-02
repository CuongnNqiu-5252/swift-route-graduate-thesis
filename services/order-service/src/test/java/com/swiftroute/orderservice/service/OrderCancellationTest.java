package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.swiftroute.orderservice.dto.request.CancelOrderRequest;
import com.swiftroute.orderservice.dto.response.OrderResponse;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.OrderRepository;

@ExtendWith(MockitoExtension.class)
class OrderCancellationTest {
    @Mock private OrderRepository orders;
    @InjectMocks private OrderService service;

    private final UUID actorId = UUID.randomUUID();
    private final Tenant tenant = Tenant.builder().id(UUID.randomUUID()).build();

    @ParameterizedTest
    @EnumSource(PlanStatus.class)
    void rejectsCancellationWhileOrderBelongsToARoute(PlanStatus planStatus) {
        var plan = DispatchPlan.builder().id(UUID.randomUUID()).tenant(tenant).planStatus(planStatus).build();
        var order = Order.builder().id(UUID.randomUUID()).tenant(tenant).dispatchPlan(plan)
                .status(OrderStatus.PLANNED).build();
        when(orders.findForUpdate(order.getId())).thenReturn(Optional.of(order));

        assertThatThrownBy(() -> service.cancelOrder(order.getId(), null, actorId, "OWNER"))
                .isInstanceOfSatisfying(AppException.class,
                        error -> assertThat(error.getErrorCode()).isEqualTo(ErrorCode.ORDER_IN_DISPATCH_PLAN));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PLANNED);
        assertThat(OrderResponse.fromEntity(order).dispatchPlanId()).isEqualTo(plan.getId());
        verify(orders, never()).save(any(Order.class));
    }

    @Test
    void permitsCancellationWhenOrderIsOutsideARoute() {
        var order = Order.builder().id(UUID.randomUUID()).tenant(tenant).build();
        when(orders.findForUpdate(order.getId())).thenReturn(Optional.of(order));
        when(orders.save(order)).thenReturn(order);

        var result = service.cancelOrder(order.getId(), new CancelOrderRequest("Khách yêu cầu"), actorId, "OWNER");

        assertThat(result.status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(result.notes()).contains("Khách yêu cầu");
        assertThat(result.dispatchPlanId()).isNull();
    }
}
