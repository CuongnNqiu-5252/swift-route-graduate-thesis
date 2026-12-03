package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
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
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.service.planning.DispatchOrchestrationService;

import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class OrderUpdateTest {
    @Mock private OrderRepository orders;
    @Mock private DispatchOrchestrationService dispatch;
    @Mock private TenantCustomFieldService customFields;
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
            .status(OrderStatus.PLANNED)
            .timeWindowStart(start)
            .timeWindowEnd(start.plusHours(1))
            .dispatchPlan(plan)
            .build();

    @BeforeEach
    void loadOrder() {
        ReflectionTestUtils.setField(service, "dispatchOrchestration", dispatch);
        when(orders.findById(order.getId())).thenReturn(Optional.of(order));
        when(orders.save(order)).thenReturn(order);
    }

    @Test
    void editingRecipientEmailKeepsTheDeliveryWindowAndRoute() {
        var request = mapper.readValue("""
                {"recipient_email":"new@example.com"}
                """, UpdateOrderRequest.class);

        var saved = service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER");

        assertThat(saved.recipientEmail()).isEqualTo("new@example.com");
        assertThat(saved.recipientName()).isEqualTo("Nguyen An");
        assertThat(saved.timeWindowStart()).isEqualTo(start);
        assertThat(saved.timeWindowEnd()).isEqualTo(start.plusHours(1));
        verifyNoInteractions(dispatch);
    }

    @Test
    void clearingTheAppointmentAndEmailUpdatesTheAssignedDraftRoute() {
        var request = mapper.readValue("""
                {"recipient_email":"","clear_time_window":true}
                """, UpdateOrderRequest.class);

        var saved = service.updateOrder(order.getId(), request, UUID.randomUUID(), "OWNER");

        assertThat(saved.recipientEmail()).isNull();
        assertThat(saved.timeWindowStart()).isNull();
        assertThat(saved.timeWindowEnd()).isNull();
        verify(dispatch).refreshBeforeDispatch(plan);
    }
}
