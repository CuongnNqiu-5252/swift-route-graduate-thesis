package com.swiftroute.orderservice.service.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.swiftroute.orderservice.client.RoutingEngineClient;
import com.swiftroute.orderservice.dto.request.MovePlanStopRequest;
import com.swiftroute.orderservice.dto.request.RemovePlanStopsRequest;
import com.swiftroute.orderservice.dto.request.RemovePlanStopsRequest.PlanStops;
import com.swiftroute.orderservice.dto.request.ReorderPlanStopsRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.LocationPoint;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse.OrderedStop;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.DeliveryTaskStatus;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.OrderRepository;

class DispatchStopMoveTest {
    private final Tenant tenant = Tenant.builder().id(UUID.randomUUID()).build();
    private final DispatchPlanRepository plans = mock(DispatchPlanRepository.class);
    private final DeliveryTaskRepository tasks = mock(DeliveryTaskRepository.class);
    private final OrderRepository orders = mock(OrderRepository.class);
    private final RoutingEngineClient routing = mock(RoutingEngineClient.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final DispatchOrchestrationService service = new DispatchOrchestrationService(
            null, orders, plans, tasks, null, routing, null, null, null, null, mapper);

    @BeforeEach
    void measureRoutesInTheRequestedOrder() {
        when(plans.saveAndFlush(any(DispatchPlan.class))).thenAnswer(call -> call.getArgument(0));
        when(routing.measureOrderedRoute(any())).thenAnswer(call -> measure(call.getArgument(0)));
    }

    @Test
    void returnsStopToItsOriginalPositionEvenWhenDroppedAtTheEnd() throws Exception {
        Order a = order("A");
        Order b = order("B");
        Order c = order("C");
        Order d = order("D");
        Order e = order("E");
        Order f = order("F");
        DispatchPlan original = draft(a, b, c, d);
        DispatchPlan other = draft(e, f);

        move(original, other, b, 1);

        assertThat(original.getOrdersInStopOrder()).containsExactly(a, c, d);
        assertThat(other.getOrdersInStopOrder()).containsExactly(e, b, f);
        assertThat(mapper.readTree(original.getRouteWaypoints()).findValuesAsText("stop_id"))
                .containsExactly(a.getId().toString(), c.getId().toString(), d.getId().toString());
        assertThat(mapper.readTree(original.getRouteWaypoints()).path(0).path("optimized_stop_ids").path(1).asText())
                .isEqualTo(b.getId().toString());

        move(other, original, b, 3);

        assertThat(original.getOrdersInStopOrder()).containsExactly(a, b, c, d);
        assertThat(other.getOrdersInStopOrder()).containsExactly(e, f);
        assertThat(mapper.readTree(original.getRouteWaypoints()).path(1).path("estimated_arrival_minutes").asInt())
                .isEqualTo(12);
        assertThat(mapper.readTree(original.getRouteWaypoints()).path(1).path("inbound_polyline").asText())
                .isEqualTo("measured-leg-" + b.getId());
        assertThat(mapper.readTree(other.getRouteWaypoints()).path(1).path("inbound_polyline").asText())
                .isEqualTo("measured-leg-" + f.getId());
        verify(routing, never()).optimizeBatch(any());
    }

    @Test
    void usesRoutingEnginesTargetOrderWhenNoInsertionPositionIsSupplied() throws Exception {
        Order a = order("A");
        Order b = order("B");
        Order c = order("C");
        DispatchPlan green = draft(a);
        DispatchPlan blue = draft(c, b);
        when(routing.optimizeBatch(any())).thenAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            assertThat(request.vehicleCount()).isEqualTo(1);
            assertThat(request.stops()).extracting(BatchOptimizationRequest.StopItem::id)
                    .containsExactly(a.getId().toString(), b.getId().toString());
            var reversed = measure(request).orElseThrow().orderedStops().reversed();
            return Optional.of(new BatchOptimizationResponse("optimized", 2, 12, reversed, 0, ""));
        });

        move(blue, green, b, null);

        assertThat(green.getOrdersInStopOrder()).containsExactly(b, a);
        assertThat(blue.getOrdersInStopOrder()).containsExactly(c);
        var saved = mapper.readTree(green.getRouteWaypoints());
        assertThat(saved.findValuesAsText("stop_id")).containsExactly(b.getId().toString(), a.getId().toString());
        assertThat(saved.path(0).path("inbound_polyline").asText()).isEqualTo("measured-leg-" + b.getId());
        verify(routing).optimizeBatch(any());
    }

    @Test
    void keepsBothSavedRoutesWhenTheSecondMeasurementFails() {
        Order a = order("A");
        Order b = order("B");
        Order c = order("C");
        DispatchPlan original = draft(a, b);
        DispatchPlan other = draft(c);
        original.setRouteWaypoints("[{\"inbound_polyline\":\"original-segment\"}]");
        other.setRouteWaypoints("[{\"inbound_polyline\":\"other-segment\"}]");
        String originalWaypoints = original.getRouteWaypoints();
        String otherWaypoints = other.getRouteWaypoints();
        doAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            return request.stops().size() == 1 ? Optional.empty() : measure(request);
        }).when(routing).measureOrderedRoute(any());

        assertThatThrownBy(() -> move(original, other, b, 1))
                .isInstanceOfSatisfying(AppException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE));

        assertThat(original.getOrdersInStopOrder()).containsExactly(a, b);
        assertThat(other.getOrdersInStopOrder()).containsExactly(c);
        assertThat(original.getRouteWaypoints()).isEqualTo(originalWaypoints);
        assertThat(other.getRouteWaypoints()).isEqualTo(otherWaypoints);
        verify(plans, never()).flush();
    }

    @Test
    void replacesOldGeometryWhenTheNewMeasurementHasOnlyTimesAndDistances() throws Exception {
        Order a = order("A");
        Order b = order("B");
        Order c = order("C");
        DispatchPlan original = draft(a, b);
        DispatchPlan other = draft(c);
        var location = new LocationPoint(10.80, 106.65, "");
        original.setRouteWaypoints(mapper.writeValueAsString(List.of(
                new OrderedStop(1, a.getId().toString(), location, 1, 6, 0, "old-first-segment"),
                new OrderedStop(2, b.getId().toString(), location, 2, 12, 0, "old-second-segment"))));
        doAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            if (request.stops().size() != 1) return measure(request);
            var stop = new OrderedStop(1, a.getId().toString(), location, 2, 8);
            return Optional.of(new BatchOptimizationResponse("test", 2, 8, List.of(stop), 0, ""));
        }).when(routing).measureOrderedRoute(any());

        move(original, other, b, 1);

        var point = mapper.readTree(original.getRouteWaypoints()).path(0);
        assertThat(point.path("stop_id").asText()).isEqualTo(a.getId().toString());
        assertThat(point.path("estimated_arrival_minutes").asInt()).isEqualTo(8);
        assertThat(point.has("inbound_polyline")).isFalse();
    }

    @Test
    void returnsLastStopAfterItsOriginalPredecessorAndKeepsOtherManualEdits() {
        Order a = order("A");
        Order b = order("B");
        Order c = order("C");
        Order d = order("D");
        Order e = order("E");
        DispatchPlan original = draft(a, b, c, d);
        DispatchPlan other = draft(e);

        move(original, other, d, 0);
        service.reorderDraftStops(tenant.getId(), original.getId(), new ReorderPlanStopsRequest(
                original.getVersion(), List.of(a.getId(), c.getId(), b.getId())));
        move(other, original, d, 0);

        assertThat(original.getOrdersInStopOrder()).containsExactly(a, c, d, b);
    }

    @Test
    void removesTheDraftOrderSnapshotWhenThePlanIsApproved() throws Exception {
        Order a = order("A");
        Order b = order("B");
        DispatchPlan original = draft(a, b);
        DispatchPlan other = draft(order("C"));
        move(original, other, b, 0);
        when(plans.save(original)).thenReturn(original);

        DispatchPlan approved = service.approvePlan(original.getId(), UUID.randomUUID(), UUID.randomUUID());

        var first = mapper.readTree(approved.getRouteWaypoints()).path(0);
        assertThat(first.has("optimized_stop_ids")).isFalse();
        assertThat(first.path("stop_id").asText()).isEqualTo(a.getId().toString());
    }

    @Test
    void releasesSelectedOrdersAcrossDraftsAndRemeasuresOnlyRetainedStops() throws Exception {
        Order first = order("First");
        Order selected = order("Selected");
        Order last = order("Last");
        Order lone = order("Lone stop");
        DispatchPlan partial = draft(first, selected, last);
        DispatchPlan emptied = draft(lone);
        partial.setRouteWaypoints(mapper.writeValueAsString(List.of(Map.of("optimized_stop_ids",
                List.of(first.getId(), selected.getId(), last.getId())))));

        var result = remove(selection(partial, selected), selection(emptied, lone));

        assertThat(result.updatedPlans()).containsExactly(partial);
        assertThat(result.removedPlanIds()).containsExactly(emptied.getId());
        assertThat(partial.getOrdersInStopOrder()).containsExactly(first, last);
        assertThat(partial.getOrdersInStopOrder()).extracting(Order::getPlanStopIndex).containsExactly(1, 2);
        assertThat(partial.getEstimatedDurationMinutes()).isEqualTo(12);
        assertThat(partial.getTotalDistanceKm()).isEqualByComparingTo("2");
        assertThat(mapper.readTree(partial.getRouteWaypoints()).findValuesAsText("stop_id"))
                .containsExactly(first.getId().toString(), last.getId().toString());
        assertThat(partial.getRouteWaypoints()).doesNotContain(selected.getId().toString());
        assertThat(List.of(selected, lone)).allSatisfy(order -> {
            assertThat(order.getStatus()).isEqualTo(OrderStatus.READY_FOR_DISPATCH);
            assertThat(order.getPlanId()).isNull();
            assertThat(order.getPlanStopIndex()).isNull();
            assertThat(order.getAssignedDriverId()).isNull();
        });
        verify(plans).delete(emptied);
        verify(routing, never()).optimizeBatch(any());
    }

    @Test
    void rejectsTheWholeSelectionWhenAnotherDraftChangesOrIsApproved() {
        Order selected = order("Selected");
        Order other = order("Other");
        DispatchPlan first = draft(order("Kept"), selected);
        DispatchPlan second = draft(other);
        PlanStops beforeEdit = selection(second, other);
        second.setVersion(second.getVersion() + 1);

        assertThatThrownBy(() -> remove(selection(first, selected), beforeEdit))
                .isInstanceOfSatisfying(AppException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo(ErrorCode.CONCURRENT_UPDATE));
        second.setPlanStatus(PlanStatus.APPROVED);
        assertThatThrownBy(() -> remove(selection(first, selected), selection(second, other)))
                .isInstanceOfSatisfying(AppException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo(ErrorCode.INVALID_PLAN_STATUS));

        assertThat(selected.getPlanId()).isEqualTo(first.getId());
        assertThat(other.getPlanId()).isEqualTo(second.getId());
        verifyNoInteractions(orders, tasks);
        verify(routing, never()).measureOrderedRoute(any());
    }

    @Test
    void doesNotReleaseAnyStopsIfARemainingRouteCannotBeMeasured() {
        Order selected = order("Selected");
        Order other = order("Other");
        DispatchPlan first = draft(order("First retained"), selected);
        DispatchPlan second = draft(order("Second retained"), other, order("Last retained"));
        doAnswer(call -> {
            BatchOptimizationRequest request = call.getArgument(0);
            return request.stops().size() == 2 ? Optional.empty() : measure(request);
        }).when(routing).measureOrderedRoute(any());

        assertThatThrownBy(() -> remove(selection(first, selected), selection(second, other)))
                .isInstanceOfSatisfying(AppException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE));

        assertThat(selected.getStatus()).isEqualTo(OrderStatus.PLANNED);
        assertThat(selected.getPlanId()).isEqualTo(first.getId());
        assertThat(other.getPlanId()).isEqualTo(second.getId());
        verifyNoInteractions(orders);
    }

    @Test
    void doesNotReleaseAnOrderWithAnActiveDeliveryTask() {
        Order selected = order("Selected");
        DispatchPlan plan = draft(selected);
        when(tasks.existsByTenantIdAndOrder_IdInAndStatus(tenant.getId(), Set.of(selected.getId()),
                DeliveryTaskStatus.OUT_FOR_DELIVERY)).thenReturn(true);

        assertThatThrownBy(() -> remove(selection(plan, selected)))
                .isInstanceOfSatisfying(AppException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo(ErrorCode.INVALID_PLAN_STATUS));

        assertThat(selected.getPlanId()).isEqualTo(plan.getId());
        verifyNoInteractions(orders);
    }

    private PlanStops selection(DispatchPlan plan, Order order) {
        return new PlanStops(plan.getId(), plan.getVersion(), List.of(order.getId()));
    }

    private DispatchOrchestrationService.RemoveStopsResult remove(PlanStops... selections) {
        return service.removeDraftStops(tenant.getId(), UUID.randomUUID(), "OWNER",
                new RemovePlanStopsRequest(List.of(selections)));
    }

    private Order order(String name) {
        return Order.builder().id(UUID.randomUUID()).recipientName(name)
                .deliveryLat(10.80).deliveryLng(106.65).status(OrderStatus.PLANNED).build();
    }

    private Optional<BatchOptimizationResponse> measure(BatchOptimizationRequest request) {
        var stops = IntStream.range(0, request.stops().size()).mapToObj(index -> {
            String id = request.stops().get(index).id();
            return new OrderedStop(index + 1, id, new LocationPoint(10.80, 106.65, ""),
                    index + 1, (index + 1) * 6, 0, "measured-leg-" + id);
        }).toList();
        return Optional.of(new BatchOptimizationResponse("test", stops.size(), stops.size() * 6, stops, 0, ""));
    }

    private DispatchPlan draft(Order... stops) {
        DispatchPlan plan = DispatchPlan.builder().id(UUID.randomUUID()).tenant(tenant).build();
        for (int index = 0; index < stops.length; index++) {
            plan.addOrder(stops[index], index + 1);
        }
        when(plans.findById(plan.getId())).thenReturn(Optional.of(plan));
        return plan;
    }

    private void move(DispatchPlan source, DispatchPlan target, Order order, Integer dropIndex) {
        service.moveDraftStop(tenant.getId(), new MovePlanStopRequest(
                source.getId(), target.getId(), order.getId(), dropIndex, source.getVersion(), target.getVersion()));
    }
}
