package com.swiftroute.orderservice.service.planning;

import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import org.springframework.stereotype.Component;

import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.repository.OrderRepository;

import lombok.RequiredArgsConstructor;

/** Read-only selection of eligible orders for route planning. */
@Component
@RequiredArgsConstructor
public class PlanningEligibilityEvaluator {

    static final ZoneId OPERATING_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    private final OrderRepository orderRepository;

    /**
     * Retrieves READY_FOR_DISPATCH orders that are eligible for inclusion in a planning batch.
     * Overdue/delayed orders are preserved so they can still be dispatched.
     *
     * @param tenantId the tenant UUID
     * @param now      current timestamp
     * @return list of eligible orders, ordered by priority then creation time
     */
    public List<Order> getEligibleOrders(UUID tenantId, Instant now) {
        return orderRepository.findAllByTenantIdAndStatus(tenantId, OrderStatus.READY_FOR_DISPATCH)
                .stream()
                .filter(Order::canJoinDispatchPlan)
                .filter(order -> isDueByPlanningDay(order, now))
                .sorted((a, b) -> {
                    // URGENT first, then HIGH, then NORMAL; within same priority sort by creation
                    // time
                    int priorityCmp = b.getPriority().ordinal() - a.getPriority().ordinal();
                    if (priorityCmp != 0)
                        return priorityCmp;
                    return a.getCreatedAt().compareTo(b.getCreatedAt());
                })
                .toList();
    }

    private boolean isDueByPlanningDay(Order order, Instant departure) {
        return order.getTimeWindowStart() == null
                || order.getTimeWindowStart().toInstant().isBefore(
                        departure.atZone(OPERATING_ZONE).toLocalDate().plusDays(1)
                                .atStartOfDay(OPERATING_ZONE).toInstant());
    }
}
