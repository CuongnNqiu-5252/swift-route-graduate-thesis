package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;

import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.OrderRepository;

@ExtendWith(MockitoExtension.class)
class OrderDeletionTest {
    @Mock private OrderRepository orders;
    @InjectMocks private OrderService service;

    private final UUID tenantId = UUID.randomUUID();
    private final UUID orderId = UUID.randomUUID();
    private final UUID actorId = UUID.randomUUID();

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"READY_FOR_DISPATCH", "CANCELLED"})
    void removesCancelledTasksAndImportReferenceBeforeDeletingEligibleOrder(OrderStatus status) {
        var order = Order.builder().id(orderId).status(status).build();
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.of(order));

        service.deleteOrder(orderId, tenantId, actorId);

        var writes = inOrder(orders);
        writes.verify(orders).deleteCancelledDeliveryTasks(tenantId, List.of(orderId));
        writes.verify(orders).deleteCompletedImportRow(tenantId, orderId);
        writes.verify(orders).delete(order);
        writes.verify(orders).flush();
    }

    @Test
    void rejectsOrderOutsideTenant() {
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.empty());

        assertDeletionRejected(ErrorCode.ORDER_NOT_FOUND);
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"READY_FOR_DISPATCH", "CANCELLED"}, mode = EnumSource.Mode.EXCLUDE)
    void rejectsOtherOrderStatuses(OrderStatus status) {
        var order = Order.builder().id(orderId).status(status).build();
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.of(order));

        assertDeletionRejected(ErrorCode.ORDER_NOT_DELETABLE);
    }

    @Test
    void protectsOrdersInARoute() {
        var order = Order.builder().id(orderId).dispatchPlan(DispatchPlan.builder().id(UUID.randomUUID()).build()).build();
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.of(order));

        assertDeletionRejected(ErrorCode.ORDER_NOT_DELETABLE);
    }

    @Test
    void protectsCancelledOrdersWithDeliveryRecords() {
        var order = Order.builder().id(orderId).status(OrderStatus.CANCELLED).build();
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.of(order));
        when(orders.findOrderIdsWithBlockingDeliveryRecords(List.of(orderId))).thenReturn(List.of(orderId));

        assertDeletionRejected(ErrorCode.ORDER_NOT_DELETABLE);
    }

    @Test
    void reportsConflictWhenRelatedRecordsPreventDeletion() {
        var order = Order.builder().id(orderId).build();
        when(orders.findByIdAndTenantIdForUpdate(orderId, tenantId)).thenReturn(Optional.of(order));
        doThrow(new DataIntegrityViolationException("foreign key")).when(orders).flush();

        assertThatThrownBy(() -> service.deleteOrder(orderId, tenantId, actorId))
                .isInstanceOfSatisfying(AppException.class,
                        error -> assertThat(error.getErrorCode()).isEqualTo(ErrorCode.ORDER_DELETE_HAS_REFERENCES));
    }

    @Test
    void batchDeleteMakesNoChangesIfAnOrderIsMissingInTenantOrHasDeliveryRecords() {
        UUID deliveredOrderId = UUID.randomUUID();
        UUID missingOrderId = UUID.randomUUID();
        var selected = List.of(orderId, deliveredOrderId, missingOrderId);
        var ready = Order.builder().id(orderId).build();
        var cancelled = Order.builder().id(deliveredOrderId).status(OrderStatus.CANCELLED).build();
        when(orders.findBatchForUpdate(tenantId, selected)).thenReturn(List.of(ready, cancelled));
        when(orders.findOrderIdsWithBlockingDeliveryRecords(selected)).thenReturn(List.of(deliveredOrderId));

        assertThat(service.deleteOrders(selected, tenantId, actorId))
                .containsExactly(deliveredOrderId, missingOrderId);
        verify(orders, never()).deleteCancelledDeliveryTasks(tenantId, selected);
        verify(orders, never()).deleteCompletedImportRows(tenantId, selected);
        verify(orders, never()).deleteAllByIdInBatch(any());
    }

    @Test
    void batchDeleteRemovesCancelledTasksAndImportReferencesBeforeDeletingAllEligibleOrders() {
        var ready = Order.builder().id(orderId).build();
        var cancelled = Order.builder().id(UUID.randomUUID()).status(OrderStatus.CANCELLED).build();
        var selected = List.of(ready.getId(), cancelled.getId());
        when(orders.findBatchForUpdate(tenantId, selected)).thenReturn(List.of(ready, cancelled));

        assertThat(service.deleteOrders(selected, tenantId, actorId)).isEmpty();

        var writes = inOrder(orders);
        writes.verify(orders).deleteCancelledDeliveryTasks(tenantId, selected);
        writes.verify(orders).deleteCompletedImportRows(tenantId, selected);
        writes.verify(orders).deleteAllByIdInBatch(selected);
    }

    @Test
    void batchPriorityLeavesTheWholeSelectionUnchangedIfAnOrderHasEnteredARoute() {
        var ready = Order.builder().id(orderId).build();
        var planned = Order.builder().id(UUID.randomUUID()).status(OrderStatus.PLANNED).build();
        var selected = List.of(ready.getId(), planned.getId());
        when(orders.findBatchForUpdate(tenantId, selected)).thenReturn(List.of(ready, planned));

        assertThat(service.updateOrderPriorities(selected, OrderPriority.URGENT, tenantId, actorId))
                .containsExactly(planned.getId());
        assertThat(ready.getPriority()).isEqualTo(OrderPriority.NORMAL);
        assertThat(planned.getPriority()).isEqualTo(OrderPriority.NORMAL);
    }

    @Test
    void batchPriorityUpdatesEveryEligibleOrder() {
        var first = Order.builder().id(orderId).build();
        var second = Order.builder().id(UUID.randomUUID()).build();
        var selected = List.of(first.getId(), second.getId());
        when(orders.findBatchForUpdate(tenantId, selected)).thenReturn(List.of(first, second));

        assertThat(service.updateOrderPriorities(selected, OrderPriority.HIGH, tenantId, actorId)).isEmpty();
        assertThat(List.of(first, second)).extracting(Order::getPriority)
                .containsExactly(OrderPriority.HIGH, OrderPriority.HIGH);
    }

    private void assertDeletionRejected(ErrorCode expectedError) {
        assertThatThrownBy(() -> service.deleteOrder(orderId, tenantId, actorId))
                .isInstanceOfSatisfying(AppException.class,
                        error -> assertThat(error.getErrorCode()).isEqualTo(expectedError));
        verify(orders, never()).deleteCancelledDeliveryTasks(tenantId, List.of(orderId));
        verify(orders, never()).deleteCompletedImportRow(tenantId, orderId);
        verify(orders, never()).delete(any(Order.class));
    }
}
