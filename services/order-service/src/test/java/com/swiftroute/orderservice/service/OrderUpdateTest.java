package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import com.swiftroute.orderservice.dto.request.UpdateOrderRequest;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.service.planning.DispatchOrchestrationService;

import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class OrderUpdateTest {
    @Mock private OrderRepository orders;
    @Mock private DispatchOrchestrationService dispatch;
    @Mock private TenantCustomFieldService customFields;
    @Mock private DeliveryZoneService deliveryZones;
    @InjectMocks private OrderService service;

    private final JsonMapper mapper = JsonMapper.builder()
            .propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE).build();
    private final OffsetDateTime start = OffsetDateTime.parse("2026-11-30T10:00:00+07:00");
    private final DispatchPlan plan = DispatchPlan.builder().id(UUID.randomUUID()).build();
    private final Order order = Order.builder()
            .id(UUID.randomUUID())
            .tenant(Tenant.builder().id(UUID.randomUUID()).build())
            .recipientName("Nguyen An")
            .recipientEmail("old@example.com")
            .deliveryAddress("Địa chỉ cũ")
            .deliveryLat(10.03)
            .deliveryLng(105.78)
            .status(OrderStatus.PLANNED)
            .timeWindowStart(start)
            .timeWindowEnd(start.plusHours(1))
            .dispatchPlan(plan)
            .build();

    @BeforeEach
    void loadOrder() {
        ReflectionTestUtils.setField(service, "dispatchOrchestration", dispatch);
        when(orders.findById(order.getId())).thenReturn(Optional.of(order));
    }

    @Test
    void editingRecipientEmailKeepsTheDeliveryWindowAndRoute() {
        when(orders.save(order)).thenReturn(order);
        var request = mapper.readValue("""
                {"recipient_email":"new@example.com"}
                """, UpdateOrderRequest.class);

        var saved = service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER");

        assertThat(saved.recipientEmail()).isEqualTo("new@example.com");
        assertThat(saved.recipientName()).isEqualTo("Nguyen An");
        assertThat(saved.timeWindowStart()).isEqualTo(start);
        assertThat(saved.timeWindowEnd()).isEqualTo(start.plusHours(1));
        assertThat(saved.deliveryAddress()).isEqualTo("Địa chỉ cũ");
        assertThat(saved.deliveryLat()).isEqualTo(10.03);
        assertThat(saved.deliveryLng()).isEqualTo(105.78);
        verifyNoInteractions(dispatch, deliveryZones);
    }

    @Test
    void clearingTheAppointmentAndEmailUpdatesTheAssignedDraftRoute() {
        when(orders.save(order)).thenReturn(order);
        var request = mapper.readValue("""
                {"recipient_email":"","clear_time_window":true}
                """, UpdateOrderRequest.class);

        var saved = service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER");

        assertThat(saved.recipientEmail()).isNull();
        assertThat(saved.timeWindowStart()).isNull();
        assertThat(saved.timeWindowEnd()).isNull();
        verify(dispatch).refreshBeforeDispatch(plan);
    }

    @Test
    void replacingTheDeliveryPointValidatesTheZoneAndRefreshesTheRoute() {
        when(orders.save(order)).thenReturn(order);
        var request = mapper.readValue("""
                {"delivery_address":" Địa chỉ mới ","delivery_lat":10.04,"delivery_lng":105.79}
                """, UpdateOrderRequest.class);

        var saved = service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER");

        assertThat(saved.deliveryAddress()).isEqualTo("Địa chỉ mới");
        assertThat(saved.deliveryLat()).isEqualTo(10.04);
        assertThat(saved.deliveryLng()).isEqualTo(105.79);
        verify(deliveryZones).validateDeliveryLocation(order.getTenant().getId(), 10.04, 105.79);
        verify(dispatch).refreshBeforeDispatch(plan);
    }

    @Test
    void rejectsAPartialDeliveryPointWithoutChangingTheOrder() {
        var request = mapper.readValue("""
                {"delivery_address":"Địa chỉ mới","delivery_lat":10.04}
                """, UpdateOrderRequest.class);

        assertThatThrownBy(() -> service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER"))
                .isInstanceOf(AppException.class);

        assertThat(order.getDeliveryAddress()).isEqualTo("Địa chỉ cũ");
        verify(orders, never()).save(order);
        verifyNoInteractions(dispatch, deliveryZones);
    }

    @Test
    void rejectsANewDeliveryPointOutsideTheAllowedZone() {
        var request = mapper.readValue("""
                {"delivery_address":"Địa chỉ mới","delivery_lat":10.04,"delivery_lng":105.79}
                """, UpdateOrderRequest.class);
        doThrow(new AppException(ErrorCode.VALIDATION_ERROR))
                .when(deliveryZones).validateDeliveryLocation(order.getTenant().getId(), 10.04, 105.79);

        assertThatThrownBy(() -> service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER"))
                .isInstanceOf(AppException.class);

        assertThat(order.getDeliveryLat()).isEqualTo(10.03);
        verify(orders, never()).save(order);
        verifyNoInteractions(dispatch);
    }
}
