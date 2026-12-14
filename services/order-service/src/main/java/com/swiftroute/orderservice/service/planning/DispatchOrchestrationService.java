package com.swiftroute.orderservice.service.planning;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.swiftroute.orderservice.client.RoutingEngineClient;
import com.swiftroute.orderservice.dto.request.ManualAssignmentRequest;
import com.swiftroute.orderservice.dto.request.MovePlanStopRequest;
import com.swiftroute.orderservice.dto.request.RemovePlanStopsRequest;
import com.swiftroute.orderservice.dto.request.ReorderPlanStopsRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest.LocationPoint;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationRequest.StopItem;
import com.swiftroute.orderservice.dto.routing.BatchOptimizationResponse;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteInsertRequest;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteInsertResponse;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteReoptimizeRequest;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteReoptimizeResponse;
import com.swiftroute.orderservice.dto.routing.DynamicRoutingDtos.RouteStopState;
import com.swiftroute.orderservice.entity.DeliveryTask;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.DeliveryTaskStatus;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.entity.enums.PlanTriggerType;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.repository.TenantRepository;
import com.swiftroute.orderservice.service.DeliveryExecutionService;
import com.swiftroute.orderservice.service.OperationalReadinessService;
import com.swiftroute.orderservice.service.TrackingEmailService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Core dispatch orchestration service.
 *
 * <p>
 * Responsibilities:
 * <ol>
 * <li>Collect eligible READY_FOR_DISPATCH orders for a tenant.</li>
 * <li>Build a {@link BatchOptimizationRequest} and call the routing
 * engine.</li>
 * <li>Persist the resulting {@link DispatchPlan}s in DRAFT state without
 * assigning a driver yet, and mark their orders as PLANNED.</li>
 * <li>Assign a driver and approve/dispatch the plan in separate steps
 * ({@link #approvePlan}, {@link #dispatchPlan}).</li>
 * </ol>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class DispatchOrchestrationService {

    private static final int MAX_VEHICLES_PER_BATCH = 50;
    private static final String OPTIMIZED_STOP_IDS = "optimized_stop_ids";

    private final TenantRepository tenantRepository;
    private final OrderRepository orderRepository;
    private final DispatchPlanRepository dispatchPlanRepository;
    private final DeliveryTaskRepository deliveryTaskRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final RoutingEngineClient routingEngineClient;
    private final PlanningEligibilityEvaluator eligibilityEvaluator;
    private final OperationalReadinessService operationalReadinessService;
    private final DeliveryExecutionService deliveryExecutionService;
    private final TrackingEmailService trackingEmailService;
    private final ObjectMapper objectMapper;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.swiftroute.orderservice.service.OrderStatusHistoryRecorder statusHistory;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.swiftroute.orderservice.service.TrackingSimulationService trackingSimulationService;

    /**
     * Creates authoritative plans for explicit manual assignments in one
     * transaction.
     */
    @Transactional
    public void assignManualBatch(UUID tenantId, UUID operatorId,
            ManualAssignmentRequest request) {
        Tenant tenant = tenantRepository.findById(tenantId)
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND));
        Map<UUID, List<Order>> groups = new java.util.LinkedHashMap<>();
        java.util.Set<UUID> seen = new java.util.HashSet<>();
        for (var assignment : request.assignments()) {
            if (!seen.add(assignment.orderId()) || assignment.planId() != null)
                throw new AppException(ErrorCode.VALIDATION_ERROR);
            operationalReadinessService.requireAssignment(tenant, assignment.driverId());
            Order order = orderRepository.findById(assignment.orderId())
                    .orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
            if (!tenantId.equals(order.getTenant().getId()))
                throw new AppException(ErrorCode.ACCESS_DENIED);
            if (!order.canJoinDispatchPlan())
                throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
            // Delivery tasks and GPS events use the authenticated user identity.
            var fleetDriver = operationalReadinessService.fleetState(tenantId).drivers().stream()
                    .filter(driver -> assignment.driverId().toString().equals(String.valueOf(driver.get("driver_id")))
                            || assignment.driverId().toString().equals(String.valueOf(driver.get("user_id"))))
                    .findFirst().orElseThrow(() -> new AppException(ErrorCode.OPERATIONS_NOT_READY));
            if (fleetDriver.get("user_id") == null)
                throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
            UUID driverUserId = UUID.fromString(fleetDriver.get("user_id").toString());
            groups.computeIfAbsent(driverUserId, ignored -> new ArrayList<>()).add(order);
        }
        Instant now = Instant.now();
        for (var group : groups.entrySet()) {
            List<Order> driverOrders = group.getValue();
            Map<String, Order> ordersById = new LinkedHashMap<>();
            driverOrders.forEach(order -> ordersById.put(order.getId().toString(), order));
            Optional<BatchOptimizationResponse> routeOpt = Optional.empty();
            try {
                routeOpt = routingEngineClient
                        .optimizeBatch(buildRoutingRequest(tenant, driverOrders, 1, driverOrders.size(), now))
                        .filter(result -> result.orderedStops() != null
                                && result.orderedStops().size() == ordersById.size()
                                && new HashSet<>(result.orderedStops().stream()
                                        .map(BatchOptimizationResponse.OrderedStop::stopId).toList())
                                        .equals(ordersById.keySet()));
            } catch (Exception ex) {
                log.warn("Fallback to local route metrics for manual assignment: {}", ex.getMessage());
            }
            if (routeOpt.isEmpty() && driverOrders.stream().anyMatch(this::hasAppointmentWindow)) {
                throw new AppException(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE);
            }

            List<Order> ordered = routeOpt.map(result -> result.orderedStops().stream()
                    .map(stop -> ordersById.get(stop.stopId())).toList()).orElse(driverOrders);
            double distanceKm = routeOpt.map(BatchOptimizationResponse::totalDistanceKm)
                    .orElseGet(() -> estimateRouteDistanceKm(tenant, driverOrders));
            int durationMin = routeOpt.map(r -> (int) Math.ceil(r.totalDurationMinutes()))
                    .orElseGet(
                            () -> Math.max(5, (int) Math.ceil((distanceKm / 28.0) * 60.0 + driverOrders.stream()
                                    .mapToDouble(Order::effectiveServiceDurationMinutes).sum())));
            String waypointsJson = routeOpt.map(r -> serializeStopWaypoints(r.orderedStops()))
                    .orElseGet(() -> serializeOrdersAsWaypoints(tenant, driverOrders, 0.0));

            DispatchPlan plan = dispatchPlanRepository.save(DispatchPlan.builder()
                    .routeCode(dispatchPlanRepository.nextRouteCode())
                    .tenant(tenant)
                    .driverId(group.getKey())
                    .triggerType(PlanTriggerType.MANUAL)
                    .totalDistanceKm(BigDecimal.valueOf(distanceKm))
                    .estimatedDurationMinutes(durationMin)
                    .routeWaypoints(waypointsJson)
                    .build());
            int index = 1;
            for (Order order : ordered) {
                OrderStatus previous = order.getStatus();
                plan.addOrder(order, index++);
                order.setStatus(OrderStatus.PLANNED);
                recordStatusChange(order, previous, OrderStatus.PLANNED, operatorId, "OPERATOR",
                        "Phân công thủ công vào tuyến điều phối");
            }
            plan.approve(operatorId);
            dispatchPlan(plan);
        }
    }

    public record CycleResult(String outcome, int eligibleOrders, List<DispatchPlan> plans) {
    }

    @Transactional
    public CycleResult executeFlowCycle(UUID tenantId, PlanTriggerType triggerType, UUID pickupLocationId) {
        return plan(tenantId, triggerType, pickupLocationId, null);
    }

    @Transactional
    public CycleResult executeFlowCycle(
            UUID tenantId, PlanTriggerType triggerType, UUID pickupLocationId, Set<UUID> orderIds) {
        return plan(tenantId, triggerType, pickupLocationId, orderIds);
    }

    private CycleResult plan(UUID tenantId, PlanTriggerType triggerType, UUID pickupLocationId, Set<UUID> orderIds) {
        Tenant tenant = tenantRepository.findById(tenantId)
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND));

        Instant now = Instant.now();
        List<Order> allEligible = eligibilityEvaluator.getEligibleOrders(tenantId, now);
        allEligible = allEligible.stream()
                .filter(order -> orderIds == null || orderIds.contains(order.getId()))
                .filter(order -> pickupLocationId == null || (order.getPickupLocation() != null
                        && pickupLocationId.equals(order.getPickupLocation().getId())))
                .toList();

        if (allEligible.isEmpty()) {
            log.info("Tenant {} planning cycle skipped — no eligible orders.", tenantId);
            return new CycleResult("NO_ORDERS", 0, List.of());
        }

        int maxOrdersPerDriver = resolveMaxOrdersPerDriver(tenant);

        Map<String, List<Order>> warehouseGroups = new LinkedHashMap<>();
        for (Order order : allEligible) {
            warehouseGroups.computeIfAbsent(pickupOriginKey(order), ignored -> new ArrayList<>()).add(order);
        }
        List<DispatchPlan> createdPlans = new ArrayList<>();

        for (List<Order> warehouseGroup : warehouseGroups.values()) {
            if (warehouseGroup.isEmpty()) {
                continue;
            }

            int maxBatchOrders = maxOrdersPerDriver * MAX_VEHICLES_PER_BATCH;
            List<Order> eligible = warehouseGroup.size() > maxBatchOrders
                    ? warehouseGroup.subList(0, maxBatchOrders)
                    : warehouseGroup;

            int neededVehicles = (int) Math.ceil((double) eligible.size() / maxOrdersPerDriver);
            int vehicleCount = Math.clamp(neededVehicles, 1, MAX_VEHICLES_PER_BATCH);

            log.info(
                    "Tenant {} starting planning cycle for warehouse group. Trigger={} EligibleOrders={} VehicleCount={}",
                    tenantId, triggerType, eligible.size(), vehicleCount);

            BatchOptimizationRequest routingRequest = buildRoutingRequest(
                    tenant, eligible, vehicleCount, maxOrdersPerDriver, now);

            Optional<BatchOptimizationResponse> routingResult = routingEngineClient.optimizeBatch(routingRequest);
            if (routingResult.isEmpty()) {
                log.error("Tenant {} planning cycle skipped warehouse group — routing engine returned no result.",
                        tenantId);
                continue;
            }
            BatchOptimizationResponse routingResponse = routingResult.get();

            List<BatchOptimizationResponse.VehicleRoute> vehicleRoutes = extractVehicleRoutes(routingResponse);
            Map<String, Order> eligibleById = new LinkedHashMap<>();
            eligible.forEach(order -> eligibleById.put(order.getId().toString(), order));
            if (!hasValidUniqueStops(vehicleRoutes, eligibleById)) {
                log.warn(
                        "Tenant {} planning skipped a warehouse group because the routing result had duplicate or unknown stops.",
                        tenantId);
                continue;
            }

            for (BatchOptimizationResponse.VehicleRoute vRoute : vehicleRoutes) {
                DispatchPlan savedPlan = persistDraftPlan(tenant, triggerType, routingResponse, vRoute, eligibleById,
                        now);
                createdPlans.add(savedPlan);
            }
        }
        return new CycleResult(createdPlans.isEmpty() ? "NO_ROUTES" : "PLANNED", allEligible.size(), createdPlans);
    }

    private List<BatchOptimizationResponse.VehicleRoute> extractVehicleRoutes(
            BatchOptimizationResponse routingResponse) {
        if (routingResponse.vehicleRoutes() != null && !routingResponse.vehicleRoutes().isEmpty()) {
            return routingResponse.vehicleRoutes().stream()
                    .filter(vr -> vr.orderedStops() != null && !vr.orderedStops().isEmpty())
                    .toList();
        }
        if (routingResponse.orderedStops() == null || routingResponse.orderedStops().isEmpty()) {
            return List.of();
        }
        return List.of(new BatchOptimizationResponse.VehicleRoute(
                0,
                routingResponse.totalDistanceKm(),
                routingResponse.totalDurationMinutes(),
                0.0,
                routingResponse.orderedStops()));
    }

    private boolean hasValidUniqueStops(
            List<BatchOptimizationResponse.VehicleRoute> vehicleRoutes,
            Map<String, Order> eligibleById) {
        Set<String> seenStops = new HashSet<>();
        return vehicleRoutes.stream()
                .flatMap(route -> route.orderedStops().stream())
                .allMatch(stop -> eligibleById.containsKey(stop.stopId()) && seenStops.add(stop.stopId()));
    }

    private DispatchPlan persistDraftPlan(
            Tenant tenant,
            PlanTriggerType triggerType,
            BatchOptimizationResponse routingResponse,
            BatchOptimizationResponse.VehicleRoute vRoute,
            Map<String, Order> eligibleById,
            Instant now) {
        DispatchPlan plan = dispatchPlanRepository.save(DispatchPlan.builder()
                .routeCode(dispatchPlanRepository.nextRouteCode())
                .tenant(tenant)
                .planStatus(PlanStatus.DRAFT)
                .driverId(null)
                .totalDistanceKm(BigDecimal.valueOf(vRoute.totalDistanceKm()))
                .estimatedDurationMinutes((int) Math.ceil(vRoute.totalDurationMinutes()))
                .triggerType(triggerType)
                .routeWaypoints(withOptimizedStopIds(serializeStopWaypoints(vRoute.orderedStops()),
                        vRoute.orderedStops().stream().map(BatchOptimizationResponse.OrderedStop::stopId).toList()))
                .build());

        List<Order> routeOrders = new ArrayList<>();
        int stopIndex = 1;
        for (BatchOptimizationResponse.OrderedStop stop : vRoute.orderedStops()) {
            Order order = eligibleById.get(stop.stopId());
            OrderStatus previous = order.getStatus();
            plan.addOrder(order, stopIndex++);
            order.setStatus(OrderStatus.PLANNED);
            order.setUpdatedAt(now);
            recordStatusChange(order, previous, OrderStatus.PLANNED, null, "SYSTEM",
                    "Xếp vào kế hoạch điều phối (" + triggerType + ")");
            routeOrders.add(order);
        }
        orderRepository.saveAll(routeOrders);

        DispatchPlan persistedPlan = dispatchPlanRepository.save(plan);
        log.info("Tenant {} dispatch plan {} saved in DRAFT (unassigned). Orders={}",
                tenant.getId(), persistedPlan.getId(), routeOrders.size());
        return persistedPlan;
    }

    /**
     * Transitions an APPROVED plan to DISPATCHED, creates/updates delivery tasks
     * for the assigned driver, and publishes a {@code plan.dispatched} outbox
     * event.
     *
     * @param plan the plan to dispatch (must be in APPROVED state)
     * @return the saved plan in DISPATCHED state
     */
    @Transactional
    public DispatchPlan dispatchPlan(DispatchPlan plan) {
        UUID driverId = plan.getDriverId();
        if (driverId == null) {
            throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
        }
        Instant now = Instant.now();
        if (plan.getPlanStatus() == PlanStatus.APPROVED
                && plan.getOrders().stream().anyMatch(this::hasAppointmentWindow)) {
            List<Order> orders = plan.getOrdersInStopOrder();
            applyMeasuredRoute(plan, orders, measureDraftRoute(plan, orders, now));
        }
        try {
            plan.dispatch();
        } catch (IllegalStateException ex) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        for (Order order : plan.getOrders()) {
            OrderStatus previous = order.getStatus();
            order.setAssignedDriverId(driverId);
            order.setStatus(OrderStatus.IN_TRANSIT);
            order.setUpdatedAt(Instant.now());
            if (previous != OrderStatus.IN_TRANSIT) {
                recordStatusChange(order, previous, OrderStatus.IN_TRANSIT, driverId, "SYSTEM",
                        "Xuất phát giao hàng theo lộ trình điều phối");
            }
            orderRepository.save(order);

            DeliveryTask task = deliveryExecutionService.assign(order, driverId);
            task.setDispatchPlanId(plan.getId());
            deliveryTaskRepository.save(task);
        }
        trackingEmailService.enqueueTrackingEmails(plan.getOrders(), TrackingEmailTrigger.ON_DISPATCH);

        DispatchPlan saved = dispatchPlanRepository.save(plan);
        publishOutboxEvent(saved, "plan.dispatched");

        log.info("Plan {} dispatched. Driver={}", saved.getId(), saved.getDriverId());
        return saved;
    }

    @Transactional
    public DispatchPlan reorderDraftStops(UUID tenantId, UUID planId, ReorderPlanStopsRequest request) {
        DispatchPlan plan = loadPlan(planId);
        if (!plan.getTenant().getId().equals(tenantId)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        if (!Objects.equals(plan.getVersion(), request.expectedVersion())) {
            throw new AppException(ErrorCode.CONCURRENT_UPDATE);
        }
        if (plan.getPlanStatus() != PlanStatus.DRAFT || plan.getDriverId() != null) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        List<UUID> requestedIds = request.orderedStopIds();
        Map<UUID, Order> stops = new LinkedHashMap<>();
        plan.getOrders().forEach(order -> stops.put(order.getId(), order));
        if (requestedIds.size() != stops.size() || !new HashSet<>(requestedIds).equals(stops.keySet())) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }
        List<UUID> currentIds = plan.getOrdersInStopOrder().stream()
                .map(Order::getId)
                .toList();
        if (currentIds.equals(requestedIds)) {
            return plan;
        }

        List<Order> orderedOrders = requestedIds.stream().map(stops::get).toList();
        if (orderedOrders.stream().anyMatch(order -> !isEditableDraftStop(order))) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        if (!pickupOriginKey(stops.get(currentIds.getFirst())).equals(pickupOriginKey(orderedOrders.getFirst()))) {
            throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
        }
        applyMeasuredRoute(plan, orderedOrders, measureDraftRoute(plan, orderedOrders));
        return dispatchPlanRepository.saveAndFlush(plan);
    }

    public record MoveStopResult(DispatchPlan sourcePlan, DispatchPlan targetPlan) {
    }

    /**
     * Moves stops between two unassigned DRAFT plans of the same tenant and
     * re-measures both routes so distance, duration and per-stop ETAs stay
     * accurate.
     * A source plan left without stops is cancelled.
     */
    @Transactional
    public MoveStopResult moveDraftStop(UUID tenantId, MovePlanStopRequest request) {
        if (request.sourcePlanId().equals(request.targetPlanId())) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }
        DispatchPlan source = loadPlan(request.sourcePlanId());
        DispatchPlan target = loadPlan(request.targetPlanId());
        for (DispatchPlan plan : List.of(source, target)) {
            if (!plan.getTenant().getId().equals(tenantId)) {
                throw new AppException(ErrorCode.ACCESS_DENIED);
            }
            if (plan.getPlanStatus() != PlanStatus.DRAFT || plan.getDriverId() != null) {
                throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
            }
        }
        if (!Objects.equals(source.getVersion(), request.expectedSourceVersion())
                || !Objects.equals(target.getVersion(), request.expectedTargetVersion())) {
            throw new AppException(ErrorCode.CONCURRENT_UPDATE);
        }

        if ((request.orderId() == null) == (request.orderIds() == null)) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }
        List<UUID> requestedIds = request.orderIds() != null ? request.orderIds() : List.of(request.orderId());
        Set<UUID> movedIds = new HashSet<>(requestedIds);
        List<Order> sourceRemaining = new ArrayList<>(source.getOrdersInStopOrder());
        List<Order> targetOrdered = new ArrayList<>(target.getOrdersInStopOrder());
        List<Order> moved = sourceRemaining.stream().filter(order -> movedIds.contains(order.getId())).toList();
        if (moved.isEmpty() || moved.size() != requestedIds.size() || targetOrdered.isEmpty()) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }
        if (sourceRemaining.stream().anyMatch(order -> !isEditableDraftStop(order))
                || targetOrdered.stream().anyMatch(order -> !isEditableDraftStop(order))) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        String sourcePickup = pickupOriginKey(sourceRemaining.getFirst());
        String targetPickup = pickupOriginKey(targetOrdered.getFirst());
        if (!sourcePickup.equals(targetPickup)
                || moved.stream().anyMatch(order -> !targetPickup.equals(pickupOriginKey(order)))) {
            throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
        }

        List<String> sourceOptimizedIds = readOptimizedStopIds(source);
        List<String> targetOptimizedIds = readOptimizedStopIds(target);
        Order swapped = null;
        if (request.swapOrderId() != null) {
            swapped = targetOrdered.stream().filter(order -> request.swapOrderId().equals(order.getId()))
                    .findFirst().orElseThrow(() -> new AppException(ErrorCode.VALIDATION_ERROR));
            if (moved.size() != 1) {
                throw new AppException(ErrorCode.VALIDATION_ERROR);
            }
            if (!sourcePickup.equals(pickupOriginKey(swapped))) {
                throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
            }
            sourceRemaining.set(sourceRemaining.indexOf(moved.getFirst()), swapped);
            targetOrdered.set(targetOrdered.indexOf(swapped), moved.getFirst());
        } else {
            if (targetOrdered.size() + moved.size() > resolveMaxOrdersPerDriver(target.getTenant())) {
                throw new AppException(ErrorCode.PLAN_MAX_ORDERS_EXCEEDED);
            }
            sourceRemaining.removeAll(moved);
            int insertAt = targetOrdered.size();
            if (request.targetIndex() != null) {
                insertAt = Math.min(request.targetIndex(), insertAt);
                if (moved.size() == 1) {
                    insertAt = returningStopIndex(moved.getFirst(), targetOrdered, targetOptimizedIds, insertAt);
                }
            }
            targetOrdered.addAll(insertAt, moved);
        }
        if (!sourceRemaining.isEmpty() && !sourcePickup.equals(pickupOriginKey(sourceRemaining.getFirst()))) {
            throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
        }

        // Get both routing results before changing order membership.
        Instant targetDeparture = effectiveDraftDeparture(target, Instant.now());
        if (swapped == null && request.targetIndex() == null) {
            targetOrdered = optimizeDraftStops(target, targetOrdered, targetDeparture);
            if (!targetPickup.equals(pickupOriginKey(targetOrdered.getFirst()))) {
                throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
            }
        }
        BatchOptimizationResponse targetMeasured = measureDraftRoute(target, targetOrdered, targetDeparture);
        BatchOptimizationResponse sourceMeasured = sourceRemaining.isEmpty()
                ? null
                : measureDraftRoute(source, sourceRemaining);

        moved.forEach(source::removeOrder);
        if (swapped != null) {
            target.removeOrder(swapped);
            source.addOrder(swapped, sourceRemaining.indexOf(swapped) + 1);
        }
        for (Order order : moved) {
            target.addOrder(order, targetOrdered.indexOf(order) + 1);
        }
        applyMeasuredRoute(target, targetOrdered, targetMeasured, targetOptimizedIds);
        if (sourceMeasured == null) {
            discardPlan(source, false);
        } else {
            applyMeasuredRoute(source, sourceRemaining, sourceMeasured, sourceOptimizedIds);
        }
        dispatchPlanRepository.flush();
        return new MoveStopResult(sourceMeasured == null ? null : source, target);
    }

    public record RemoveStopsResult(List<DispatchPlan> updatedPlans, List<UUID> removedPlanIds) {
    }

    private record DraftStopRemoval(DispatchPlan plan, List<Order> removed, List<Order> remaining) {
    }

    @Transactional
    public RemoveStopsResult removeDraftStops(UUID tenantId, UUID operatorId, String operatorRole,
            RemovePlanStopsRequest request) {
        List<DraftStopRemoval> removals = new ArrayList<>();
        Set<UUID> planIds = new HashSet<>();
        Set<UUID> selectedOrderIds = new HashSet<>();
        for (var selection : request.plans()) {
            if (!planIds.add(selection.planId())) {
                throw new AppException(ErrorCode.VALIDATION_ERROR);
            }
            for (UUID orderId : selection.orderIds()) {
                if (!selectedOrderIds.add(orderId)) {
                    throw new AppException(ErrorCode.VALIDATION_ERROR);
                }
            }

            DispatchPlan plan = loadPlan(selection.planId());
            if (!tenantId.equals(plan.getTenant().getId())) {
                throw new AppException(ErrorCode.ACCESS_DENIED);
            }
            if (!Objects.equals(plan.getVersion(), selection.expectedVersion())) {
                throw new AppException(ErrorCode.CONCURRENT_UPDATE);
            }
            if (plan.getPlanStatus() != PlanStatus.DRAFT || plan.getDriverId() != null
                    || plan.getOrders().stream().anyMatch(order -> !isEditableDraftStop(order))) {
                throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
            }

            Set<UUID> orderIds = new HashSet<>(selection.orderIds());
            List<Order> ordered = plan.getOrdersInStopOrder();
            List<Order> removed = ordered.stream().filter(order -> orderIds.contains(order.getId())).toList();
            if (removed.isEmpty() || removed.size() != orderIds.size()) {
                throw new AppException(ErrorCode.VALIDATION_ERROR);
            }
            List<Order> remaining = ordered.stream().filter(order -> !orderIds.contains(order.getId())).toList();
            if (!remaining.isEmpty() && !pickupOriginKey(ordered.getFirst()).equals(pickupOriginKey(remaining.getFirst()))) {
                throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
            }
            removals.add(new DraftStopRemoval(plan, removed, remaining));
        }

        if (removals.isEmpty() || deliveryTaskRepository.existsByTenantIdAndOrder_IdInAndStatus(
                tenantId, selectedOrderIds, DeliveryTaskStatus.OUT_FOR_DELIVERY)
                || !deliveryTaskRepository.findPlanIdsWithDeliveryStatus(
                        tenantId, planIds, DeliveryTaskStatus.OUT_FOR_DELIVERY).isEmpty()) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        // Measure every remaining route before changing any order or plan.
        Map<UUID, BatchOptimizationResponse> measurements = new LinkedHashMap<>();
        for (DraftStopRemoval removal : removals) {
            if (!removal.remaining().isEmpty()) {
                measurements.put(removal.plan().getId(), measureDraftRoute(removal.plan(), removal.remaining()));
            }
        }

        List<DispatchPlan> updatedPlans = new ArrayList<>();
        List<UUID> removedPlanIds = new ArrayList<>();
        for (DraftStopRemoval removal : removals) {
            DispatchPlan plan = removal.plan();
            removal.removed().forEach(order -> releasePlanStop(plan, order, operatorId, operatorRole));
            if (removal.remaining().isEmpty()) {
                discardPlan(plan, false);
                removedPlanIds.add(plan.getId());
            } else {
                var removedIds = removal.removed().stream().map(order -> order.getId().toString()).toList();
                List<String> optimizedIds = readOptimizedStopIds(plan).stream()
                        .filter(id -> !removedIds.contains(id)).toList();
                applyMeasuredRoute(plan, removal.remaining(), measurements.get(plan.getId()), optimizedIds);
                updatedPlans.add(plan);
            }
        }
        dispatchPlanRepository.flush();
        return new RemoveStopsResult(updatedPlans, removedPlanIds);
    }

    private List<Order> optimizeDraftStops(DispatchPlan plan, List<Order> stops, Instant departure) {
        Map<String, Order> byId = new LinkedHashMap<>();
        stops.forEach(order -> byId.put(order.getId().toString(), order));
        var result = routingEngineClient.optimizeBatch(
                buildRoutingRequest(plan.getTenant(), stops, 1, stops.size(), departure))
                .orElseThrow(() -> new AppException(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE));
        List<String> optimizedIds = result.orderedStops() == null ? List.of()
                : result.orderedStops().stream()
                        .map(BatchOptimizationResponse.OrderedStop::stopId).toList();
        if (optimizedIds.size() != stops.size() || !new HashSet<>(optimizedIds).equals(byId.keySet())) {
            throw new AppException(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE);
        }
        return optimizedIds.stream().map(byId::get).toList();
    }

    private int returningStopIndex(Order moved, List<Order> current, List<String> optimizedIds, int dropIndex) {
        int originalIndex = optimizedIds.indexOf(moved.getId().toString());
        if (originalIndex < 0) {
            return dropIndex;
        }
        List<String> currentIds = current.stream().map(order -> order.getId().toString()).toList();
        // Anchor to a surviving neighbor without moving any of the current stops.
        for (int index = originalIndex + 1; index < optimizedIds.size(); index++) {
            int next = currentIds.indexOf(optimizedIds.get(index));
            if (next >= 0) {
                return next;
            }
        }
        for (int index = originalIndex - 1; index >= 0; index--) {
            int previous = currentIds.indexOf(optimizedIds.get(index));
            if (previous >= 0) {
                return previous + 1;
            }
        }
        return dropIndex;
    }

    private boolean isEditableDraftStop(Order order) {
        return order.getAssignedDriverId() == null
                && (order.getStatus() == OrderStatus.PLANNED || order.getStatus() == OrderStatus.READY_FOR_DISPATCH);
    }

    public void refreshBeforeDispatch(DispatchPlan plan) {
        if (plan.getPlanStatus() != PlanStatus.DRAFT && plan.getPlanStatus() != PlanStatus.APPROVED) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        List<Order> ordered = plan.getOrdersInStopOrder();
        applyMeasuredRoute(plan, ordered, measureDraftRoute(plan, ordered));
        dispatchPlanRepository.saveAndFlush(plan);
    }

    private BatchOptimizationResponse measureDraftRoute(DispatchPlan plan, List<Order> ordered) {
        return measureDraftRoute(plan, ordered, effectiveDraftDeparture(plan, Instant.now()));
    }

    private Instant effectiveDraftDeparture(DispatchPlan plan, Instant now) {
        Instant created = plan.getCreatedAt();
        if (created == null) {
            return now;
        }
        return created.isBefore(now) ? now : created;
    }

    private boolean hasAppointmentWindow(Order order) {
        return order != null && (order.getTimeWindowStart() != null || order.getTimeWindowEnd() != null);
    }

    private BatchOptimizationResponse measureDraftRoute(DispatchPlan plan, List<Order> ordered, Instant departure) {
        BatchOptimizationResponse measured = routingEngineClient.measureOrderedRoute(
                buildRoutingRequest(plan.getTenant(), ordered, 1, ordered.size(), departure))
                .orElseThrow(() -> new AppException(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE));
        List<String> expected = ordered.stream().map(order -> order.getId().toString()).toList();
        if (measured.orderedStops() == null || !measured.orderedStops().stream()
                .map(BatchOptimizationResponse.OrderedStop::stopId).toList().equals(expected)) {
            throw new AppException(ErrorCode.ROUTE_MEASUREMENT_UNAVAILABLE);
        }
        return measured;
    }

    private void applyMeasuredRoute(DispatchPlan plan, List<Order> ordered, BatchOptimizationResponse measured) {
        List<String> optimizedIds = plan.getPlanStatus() == PlanStatus.DRAFT ? readOptimizedStopIds(plan) : List.of();
        applyMeasuredRoute(plan, ordered, measured, optimizedIds);
    }

    private void applyMeasuredRoute(DispatchPlan plan, List<Order> ordered, BatchOptimizationResponse measured,
            List<String> optimizedIds) {
        for (int index = 0; index < ordered.size(); index++) {
            ordered.get(index).setPlanStopIndex(index + 1);
        }
        String waypoints = serializeStopWaypoints(measured.orderedStops());
        plan.setRouteWaypoints(optimizedIds.isEmpty() ? waypoints : withOptimizedStopIds(waypoints, optimizedIds));
        plan.setTotalDistanceKm(BigDecimal.valueOf(measured.totalDistanceKm()));
        plan.setEstimatedDurationMinutes((int) Math.ceil(measured.totalDurationMinutes()));
        plan.setUpdatedAt(Instant.now());
    }

    /**
     * Manually approves a DRAFT plan (operator action from Web Admin).
     *
     * @param planId         UUID of the plan
     * @param approvedByUser UUID of the approving operator
     * @param driverId       optional driver UUID override
     * @return approved plan
     */
    @Transactional
    public DispatchPlan approvePlan(UUID planId, UUID approvedByUser, UUID driverId) {
        DispatchPlan plan = loadPlan(planId);
        if (driverId != null) {
            plan.setDriverId(driverId);
        }
        if (plan.getDriverId() == null) {
            throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
        }
        try {
            plan.approve(approvedByUser);
        } catch (IllegalStateException ex) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        plan.setRouteWaypoints(withOptimizedStopIds(plan.getRouteWaypoints(), List.of()));
        plan = dispatchPlanRepository.save(plan);
        log.info("Plan {} approved by user {}.", planId, approvedByUser);
        return plan;
    }

    @Transactional
    public DispatchPlan reassignDriver(UUID tenantId, UUID planId, UUID driverId, Long expectedVersion) {
        DispatchPlan plan = loadPlan(planId);
        if (!tenantId.equals(plan.getTenant().getId())) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        if (plan.getPlanStatus() != PlanStatus.APPROVED) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        if (driverId.equals(plan.getDriverId())) {
            return plan;
        }
        if (!Objects.equals(plan.getVersion(), expectedVersion)) {
            throw new AppException(ErrorCode.CONCURRENT_UPDATE);
        }

        var fleet = operationalReadinessService.fleetState(tenantId);
        if (!fleet.available() || fleet.drivers().stream()
                .noneMatch(driver -> driverId.toString().equals(String.valueOf(driver.get("user_id"))))) {
            throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
        }

        plan.setDriverId(driverId);
        plan.setUpdatedAt(Instant.now());
        return dispatchPlanRepository.saveAndFlush(plan);
    }

    /**
     * Cancels and removes a non-completed plan, returning its stops to the dispatch
     * queue.
     *
     * @param planId UUID of the plan
     * @param reason cancellation reason for logs/audit
     * @return the removed plan snapshot
     */
    @Transactional
    public DispatchPlan cancelPlan(UUID planId, String reason) {
        DispatchPlan plan = loadPlan(planId);
        discardPlan(plan, true);
        log.info("Plan {} cancelled and removed. Reason={}", planId, reason);
        return plan;
    }

    /**
     * Records driver acknowledgement for a DISPATCHED plan and ensures
     * associated delivery tasks are active in OUT_FOR_DELIVERY.
     */
    @Transactional
    public DispatchPlan acknowledgeByDriver(UUID planId) {
        DispatchPlan plan = loadPlan(planId);
        try {
            plan.acknowledge();
        } catch (IllegalStateException ex) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        for (Order order : plan.getOrders()) {
            deliveryTaskRepository.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                    .ifPresent(task -> {
                        if (task.getStatus() != DeliveryTaskStatus.OUT_FOR_DELIVERY
                                && task.getStatus() != DeliveryTaskStatus.COMPLETED
                                && task.getStatus() != DeliveryTaskStatus.FAILED
                                && task.getStatus() != DeliveryTaskStatus.CANCELLED) {
                            task.setStatus(DeliveryTaskStatus.OUT_FOR_DELIVERY);
                            task.setUpdatedAt(Instant.now());
                            deliveryTaskRepository.save(task);
                        }
                    });
        }

        DispatchPlan saved = dispatchPlanRepository.save(plan);
        publishOutboxEvent(saved, "plan.acknowledged");
        return saved;
    }

    private void discardPlan(DispatchPlan plan, boolean publishOutbox) {
        if (plan.getPlanStatus() == PlanStatus.COMPLETED) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }
        List<UUID> releasedOrderIds = releasePlanStops(plan);
        orderRepository.flush();

        if (plan.getOrders().isEmpty()) {
            if (publishOutbox) {
                publishOutboxEvent(plan, "plan.cancelled");
            }
            if (plan.getId() != null) {
                dispatchPlanRepository.clearIncidentReferences(plan.getId());
                dispatchPlanRepository.clearTaskReferences(plan.getId());
            }
            dispatchPlanRepository.delete(plan);
            return;
        }

        // Partially completed route: retain DELIVERED/FAILED/RETURNING/RETURNED stops
        // on the plan
        // and close the plan cleanly instead of deleting it (which would violate
        // fk_orders_current_dispatch_plan).
        if (plan.getId() != null && !releasedOrderIds.isEmpty()) {
            deliveryTaskRepository.cancelTasksForPlanOrders(plan.getId(), releasedOrderIds);
        }
        List<Order> retainedOrders = plan.getOrdersInStopOrder();
        for (int index = 0; index < retainedOrders.size(); index++) {
            retainedOrders.get(index).setPlanStopIndex(index + 1);
        }
        double retainedDistanceKm = estimateRouteDistanceKm(plan.getTenant(), retainedOrders);
        plan.setTotalDistanceKm(BigDecimal.valueOf(retainedDistanceKm));
        plan.setEstimatedDurationMinutes(Math.max(
                5,
                (int) Math.ceil((retainedDistanceKm / 28.0) * 60.0
                        + retainedOrders.stream().mapToDouble(Order::effectiveServiceDurationMinutes).sum())));
        if (plan.getPlanStatus() == PlanStatus.DISPATCHED) {
            plan.complete();
        }
        DispatchPlan saved = dispatchPlanRepository.save(plan);
        if (publishOutbox) {
            publishOutboxEvent(saved, "plan.cancelled");
        }
    }

    private List<UUID> releasePlanStops(DispatchPlan plan) {
        List<Order> released = plan.getOrders().stream()
                .filter(order -> order.getStatus() == OrderStatus.PLANNED
                        || order.getStatus() == OrderStatus.IN_TRANSIT)
                .toList();
        List<UUID> releasedIds = new ArrayList<>(released.size());
        for (Order order : released) {
            releasedIds.add(order.getId());
            releasePlanStop(plan, order, null, "SYSTEM");
        }
        retainCurrentWaypoints(plan);
        return releasedIds;
    }

    private void releasePlanStop(DispatchPlan plan, Order order, UUID actorId, String actorRole) {
        OrderStatus previous = order.getStatus();
        plan.removeOrder(order);
        order.setStatus(OrderStatus.READY_FOR_DISPATCH);
        order.setAssignedDriverId(null);
        recordStatusChange(order, previous, OrderStatus.READY_FOR_DISPATCH, actorId, actorRole,
                "Trả đơn về hàng chờ điều phối");
        orderRepository.save(order);
    }

    /**
     * Detaches a failed or returning order from its dispatch plan and resets its
     * delivery task
     * so the order can return cleanly to {@code READY_FOR_DISPATCH} for the next
     * route.
     */
    @Transactional
    public void detachOrderForRequeue(Order order) {
        UUID planId = order.getPlanId();
        if (planId != null) {
            DispatchPlan plan = loadPlan(planId);
            if (plan.removeOrder(order)) {
                orderRepository.saveAndFlush(order);
                if (plan.getPlanStatus() == PlanStatus.COMPLETED) {
                    List<Order> remaining = plan.getOrdersInStopOrder();
                    for (int index = 0; index < remaining.size(); index++) {
                        remaining.get(index).setPlanStopIndex(index + 1);
                    }
                    retainCurrentWaypoints(plan);
                    plan.setUpdatedAt(Instant.now());
                    dispatchPlanRepository.save(plan);
                } else if (plan.getOrders().isEmpty()) {
                    if (plan.getPlanStatus() == PlanStatus.DISPATCHED) {
                        plan.complete();
                        plan.setRouteWaypoints("[]");
                        plan.setTotalDistanceKm(BigDecimal.ZERO);
                        plan.setEstimatedDurationMinutes(0);
                        plan.setUpdatedAt(Instant.now());
                        dispatchPlanRepository.save(plan);
                    } else {
                        discardPlan(plan, false);
                    }
                } else {
                    refreshRemainingRoute(plan, "ORDER_REQUEUED");
                    plan.setUpdatedAt(Instant.now());
                    dispatchPlanRepository.save(plan);
                    deliveryExecutionService.completeDeliveryPlanIfFinished(planId);
                }
            }
        }
        deliveryTaskRepository.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                .ifPresent(task -> {
                    task.setDispatchPlanId(null);
                    if (task.getStatus() != DeliveryTaskStatus.COMPLETED) {
                        task.setStatus(DeliveryTaskStatus.CANCELLED);
                    }
                    task.setUpdatedAt(Instant.now());
                    deliveryTaskRepository.save(task);
                });
    }

    private void retainCurrentWaypoints(DispatchPlan plan) {
        if (plan.getOrders().isEmpty() || plan.getRouteWaypoints() == null) {
            plan.setRouteWaypoints("[]");
            return;
        }

        Set<String> currentOrderIds = new HashSet<>();
        plan.getOrders().forEach(order -> currentOrderIds.add(order.getId().toString()));
        ArrayNode retained = objectMapper.createArrayNode();
        try {
            JsonNode waypoints = objectMapper.readTree(plan.getRouteWaypoints());
            if (waypoints != null && waypoints.isArray()) {
                for (JsonNode waypoint : waypoints) {
                    String orderId = waypoint.path("stop_id").asText(waypoint.path("stopId").asText());
                    if (currentOrderIds.contains(orderId)) {
                        if (waypoint instanceof ObjectNode point) {
                            point.remove("inbound_polyline");
                        }
                        retained.add(waypoint);
                    }
                }
            }
        } catch (JsonProcessingException ex) {
            log.warn("Discarded unreadable route waypoints for plan {}", plan.getId());
        }
        plan.setRouteWaypoints(retained.toString());
    }

    /**
     * Moves one physical package responsibility between drivers and keeps every
     * execution projection in sync across active delivery plans.
     */
    @Transactional
    public void synchronizePackageTransfer(
            Order order,
            UUID fromDriverId,
            UUID toDriverId,
            String taskType) {
        if (order == null
                || order.getStatus() == OrderStatus.DELIVERED
                || fromDriverId == null
                || toDriverId == null
                || fromDriverId.equals(toDriverId)
                || !"DELIVERY".equals(taskType)
                || !fromDriverId.equals(order.getAssignedDriverId())) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }

        DeliveryTask task = deliveryTaskRepository.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                .orElseGet(() -> DeliveryTask.builder()
                        .order(order)
                        .tenantId(order.getTenant().getId())
                        .driverId(fromDriverId)
                        .taskType("DELIVERY")
                        .status(DeliveryTaskStatus.OUT_FOR_DELIVERY)
                        .build());
        if (task.getStatus() == DeliveryTaskStatus.COMPLETED
                || task.getStatus() == DeliveryTaskStatus.CANCELLED) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }

        UUID sourcePlanId = order.getPlanId();
        DispatchPlan sourcePlan = sourcePlanId == null ? null : loadPlan(sourcePlanId);
        if (sourcePlan != null) {
            detachTransferredOrder(sourcePlan, order, fromDriverId);
        }

        DispatchPlan targetPlan = findOrCreateTransferTargetPlan(order, toDriverId);
        attachTransferredOrder(targetPlan, order);

        Instant now = Instant.now();
        order.setAssignedDriverId(toDriverId);
        order.setUpdatedAt(now);
        orderRepository.save(order);

        task.setDriverId(toDriverId);
        task.setDispatchPlanId(targetPlan != null ? targetPlan.getId() : null);
        task.setUpdatedAt(now);
        deliveryTaskRepository.save(task);

        log.info(
                "Package transfer synchronized: order={}, taskType={}, fromDriver={}, toDriver={}, sourcePlan={}, targetPlan={}",
                order.getId(), taskType, fromDriverId, toDriverId, sourcePlanId,
                targetPlan != null ? targetPlan.getId() : null);
    }

    private void detachTransferredOrder(DispatchPlan plan, Order order, UUID fromDriverId) {
        if (!fromDriverId.equals(plan.getDriverId()) || !plan.removeOrder(order)) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        if (plan.getPlanStatus() == PlanStatus.COMPLETED) {
            retainCurrentWaypoints(plan);
        } else if (plan.getOrders().isEmpty()) {
            if (plan.getPlanStatus() == PlanStatus.DISPATCHED) {
                plan.complete();
                plan.setRouteWaypoints("[]");
                plan.setTotalDistanceKm(BigDecimal.ZERO);
                plan.setEstimatedDurationMinutes(0);
            } else {
                discardPlan(plan, false);
                return;
            }
        } else {
            refreshRemainingRoute(plan, "PACKAGE_HANDOVER");
        }
        plan.setUpdatedAt(Instant.now());
        dispatchPlanRepository.save(plan);
        publishOutboxEvent(plan, "route.updated");
    }

    private DispatchPlan findOrCreateTransferTargetPlan(Order order, UUID toDriverId) {
        List<DispatchPlan> candidates = dispatchPlanRepository.findAllByDriverIdAndPlanStatusIn(
                toDriverId, List.of(PlanStatus.DISPATCHED));
        Optional<DispatchPlan> existing = candidates.stream()
                .filter(plan -> plan.getTenant().getId().equals(order.getTenant().getId()))
                .findFirst();
        if (existing.isPresent()) {
            return existing.get();
        }

        DispatchPlan plan = DispatchPlan.builder()
                .routeCode(dispatchPlanRepository.nextRouteCode())
                .tenant(order.getTenant())
                .driverId(toDriverId)
                .triggerType(PlanTriggerType.MANUAL)
                .routeWaypoints("[]")
                .totalDistanceKm(BigDecimal.ZERO)
                .estimatedDurationMinutes(0)
                .build();
        plan.approve(null);
        plan.dispatch();
        plan.acknowledge();
        return dispatchPlanRepository.saveAndFlush(plan);
    }

    private void attachTransferredOrder(DispatchPlan plan, Order order) {
        if (order.getPlanId() != null) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        boolean newlyCreatedTransferPlan = plan.getOrders().isEmpty();
        Instant now = Instant.now();
        if (plan.getOrders().isEmpty()) {
            plan.addOrder(order, 1);
            refreshLocalRouteSnapshot(plan);
        } else {
            LocationPoint driverLoc = resolvePlanOrigin(plan, null, null);
            List<RouteStopState> currentStops = buildCurrentStopStates(plan);
            StopItem newStop = new StopItem(
                    order.getId().toString(),
                    order.getRecipientName(),
                    new LocationPoint(order.getDeliveryLat(), order.getDeliveryLng(), order.getDeliveryAddress()),
                    order.getWeightKg() != null ? order.getWeightKg() : 0.0,
                    order.getTimeWindowStart() != null ? order.getTimeWindowStart().toInstant().toString() : null,
                    order.getTimeWindowEnd() != null ? order.getTimeWindowEnd().toInstant().toString() : null,
                    (double) order.effectiveServiceDurationMinutes(),
                    resolveOrderPriority(order));
            double[] weights = optimizationWeights(plan.getTenant());
            Optional<RouteInsertResponse> result = routingEngineClient.optimizeInsert(
                    new RouteInsertRequest(driverLoc, currentStops, newStop, 45.0, weights[0], weights[1]));
            if (result.isEmpty() || !result.get().feasible()) {
                throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
            }
            RouteInsertResponse inserted = result.get();
            applyUpdatedStopSequence(plan, inserted.orderedStops(), order);
            synchronizeActivePlanStops(
                    plan,
                    inserted.orderedStops(),
                    order,
                    inserted.totalDistanceKm(),
                    inserted.totalDurationMinutes(),
                    now);
        }
        plan.setUpdatedAt(now);
        dispatchPlanRepository.save(plan);
        publishOutboxEvent(plan, newlyCreatedTransferPlan ? "plan.dispatched" : "route.updated", true);
    }

    private void refreshRemainingRoute(DispatchPlan plan, String reason) {
        if (plan.getPlanStatus() != PlanStatus.DISPATCHED) {
            refreshLocalRouteSnapshot(plan);
            return;
        }
        double[] weights = optimizationWeights(plan.getTenant());
        Optional<RouteReoptimizeResponse> result = routingEngineClient.optimizeReoptimize(
                new RouteReoptimizeRequest(
                        resolvePlanOrigin(plan, null, null),
                        buildCurrentStopStates(plan),
                        reason,
                        0.0,
                        weights[0],
                        weights[1]));
        if (result.isEmpty()) {
            refreshLocalRouteSnapshot(plan);
            return;
        }
        RouteReoptimizeResponse refreshed = result.get();
        applyUpdatedStopSequence(plan, refreshed.orderedStops(), null);
        synchronizeActivePlanStops(
                plan,
                refreshed.orderedStops(),
                null,
                refreshed.totalDistanceKm(),
                refreshed.totalDurationMinutes(),
                Instant.now());
    }

    private void refreshLocalRouteSnapshot(DispatchPlan plan) {
        List<Order> remaining = plan.getOrdersInStopOrder();
        for (int index = 0; index < remaining.size(); index++) {
            remaining.get(index).setPlanStopIndex(index + 1);
        }
        Instant now = Instant.now();
        double anchorOffsetMinutes = plan.getPlanStatus() == PlanStatus.DISPATCHED
                ? computeAnchorOffsetMinutes(plan, now)
                : 0.0;
        double distanceKm = estimateRouteDistanceKm(plan.getTenant(), remaining);
        String waypoints = serializeOrdersAsWaypoints(plan.getTenant(), remaining, anchorOffsetMinutes);
        plan.setRouteWaypoints(plan.getPlanStatus() == PlanStatus.DRAFT
                ? withOptimizedStopIds(waypoints, readOptimizedStopIds(plan))
                : waypoints);
        plan.setTotalDistanceKm(BigDecimal.valueOf(distanceKm));
        plan.setEstimatedDurationMinutes(Math.max(
                5,
                (int) Math.ceil(anchorOffsetMinutes + (distanceKm / 28.0) * 60.0
                        + remaining.stream().mapToDouble(Order::effectiveServiceDurationMinutes).sum())));
    }

    private double[] optimizationWeights(Tenant tenant) {
        double timeWeight = tenant.getOptimizationWeights() != null
                && tenant.getOptimizationWeights().getTimeWeight() != null
                        ? tenant.getOptimizationWeights().getTimeWeight()
                        : 0.5;
        double costWeight = tenant.getOptimizationWeights() != null
                && tenant.getOptimizationWeights().getCostWeight() != null
                        ? tenant.getOptimizationWeights().getCostWeight()
                        : 0.5;
        return new double[] { timeWeight, costWeight };
    }

    @Transactional
    public DispatchPlan insertOrderBeforeDispatch(UUID tenantId, UUID planId, UUID newOrderId) {
        DispatchPlan plan = dispatchPlanRepository.findByIdAndTenantId(planId, tenantId)
                .orElseThrow(() -> new AppException(ErrorCode.PLAN_NOT_FOUND));
        if (plan.getPlanStatus() != PlanStatus.DRAFT && plan.getPlanStatus() != PlanStatus.APPROVED) {
            throw new AppException(ErrorCode.INVALID_PLAN_STATUS);
        }

        Order newOrder = orderRepository.findByIdAndTenantIdForUpdate(newOrderId, tenantId)
                .orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        if (!newOrder.canJoinDispatchPlan()) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }

        Tenant tenant = plan.getTenant();
        List<Order> currentOrders = plan.getOrdersInStopOrder();
        if (currentOrders.size() >= resolveMaxOrdersPerDriver(tenant)) {
            throw new AppException(ErrorCode.PLAN_MAX_ORDERS_EXCEEDED);
        }
        if (!currentOrders.isEmpty()
                && !pickupOriginKey(currentOrders.getFirst()).equals(pickupOriginKey(newOrder))) {
            throw new AppException(ErrorCode.PLAN_PICKUP_MISMATCH);
        }

        var origin = resolveDepot(tenant, currentOrders.isEmpty() ? List.of(newOrder) : currentOrders);
        var newStop = new StopItem(
                newOrder.getId().toString(),
                newOrder.getRecipientName(),
                new LocationPoint(newOrder.getDeliveryLat(), newOrder.getDeliveryLng(), newOrder.getDeliveryAddress()),
                newOrder.getWeightKg() != null ? newOrder.getWeightKg() : 0.0,
                newOrder.getTimeWindowStart() != null ? newOrder.getTimeWindowStart().toInstant().toString() : null,
                newOrder.getTimeWindowEnd() != null ? newOrder.getTimeWindowEnd().toInstant().toString() : null,
                (double) newOrder.effectiveServiceDurationMinutes(),
                resolveOrderPriority(newOrder));
        double[] weights = optimizationWeights(tenant);
        var insertion = routingEngineClient.optimizeInsert(
                new RouteInsertRequest(origin, buildCurrentStopStates(plan), newStop, 45.0, weights[0], weights[1]))
                .filter(RouteInsertResponse::feasible)
                .orElseThrow(() -> new AppException(ErrorCode.ROUTE_INSERT_NOT_FEASIBLE));
        applyUpdatedStopSequence(plan, insertion.orderedStops(), newOrder);
        List<Order> ordered = plan.getOrdersInStopOrder();
        var measured = measureDraftRoute(plan, ordered);
        List<String> optimizedIds = plan.getPlanStatus() == PlanStatus.DRAFT
                ? ordered.stream().map(order -> order.getId().toString()).toList()
                : List.of();
        applyMeasuredRoute(plan, ordered, measured, optimizedIds);

        OrderStatus previous = newOrder.getStatus();
        newOrder.setStatus(OrderStatus.PLANNED);
        newOrder.setUpdatedAt(Instant.now());
        orderRepository.save(newOrder);
        recordStatusChange(newOrder, previous, OrderStatus.PLANNED, null, "SYSTEM",
                "Chèn đơn vào tuyến trước khi giao tuyến");
        return dispatchPlanRepository.saveAndFlush(plan);
    }

    /**
     * Safely reoptimizes the remaining uncompleted stops of an active DISPATCHED
     * plan using OR-Tools POST /optimize/reoptimize (P3.3 & P3.4).
     */
    @Transactional
    public DispatchPlan reoptimizeActivePlan(
            UUID planId,
            String reason,
            Double driverLat,
            Double driverLng) {
        DispatchPlan plan = loadPlan(planId);
        if (plan.getPlanStatus() != PlanStatus.DISPATCHED) {
            return plan;
        }

        Tenant tenant = plan.getTenant();
        LocationPoint driverLoc = resolvePlanOrigin(plan, driverLat, driverLng);

        List<RouteStopState> currentStops = buildCurrentStopStates(plan);
        double timeW = tenant.getOptimizationWeights() != null
                && tenant.getOptimizationWeights().getTimeWeight() != null
                        ? tenant.getOptimizationWeights().getTimeWeight()
                        : 0.5;
        double costW = tenant.getOptimizationWeights() != null
                && tenant.getOptimizationWeights().getCostWeight() != null
                        ? tenant.getOptimizationWeights().getCostWeight()
                        : 0.5;

        Optional<RouteReoptimizeResponse> reoptOpt = routingEngineClient.optimizeReoptimize(
                new RouteReoptimizeRequest(driverLoc, currentStops, reason, 0.2, timeW, costW));

        if (reoptOpt.isEmpty()) {
            log.info("Reoptimization for plan {} returned empty; keeping existing sequence.", planId);
            return plan;
        }

        Instant now = Instant.now();
        RouteReoptimizeResponse reopt = reoptOpt.get();
        if (reopt.stopsChanged()) {
            applyUpdatedStopSequence(plan, reopt.orderedStops(), null);
        }
        synchronizeActivePlanStops(
                plan,
                reopt.orderedStops(),
                null,
                reopt.totalDistanceKm(),
                reopt.totalDurationMinutes(),
                now);
        plan.setUpdatedAt(now);

        DispatchPlan saved = dispatchPlanRepository.save(plan);
        publishOutboxEvent(saved, "route.updated");
        if (reopt.stopsChanged()) {
            log.info("Active plan {} reoptimized (reason={}). Saved {} km.",
                    planId, reason, reopt.distanceSavedKm());
        } else {
            log.info("Active plan {} kept sequence and refreshed remaining ETAs (reason={}).",
                    planId, reason);
        }
        return saved;
    }

    private List<RouteStopState> buildCurrentStopStates(DispatchPlan plan) {
        return plan.getOrdersInStopOrder().stream()
                .map(o -> {
                    boolean completed = isOrderCompleted(o);
                    return new RouteStopState(
                            o.getId().toString(),
                            o.getRecipientName(),
                            new LocationPoint(o.getDeliveryLat(), o.getDeliveryLng(), o.getDeliveryAddress()),
                            o.getWeightKg() != null ? o.getWeightKg() : 0.0,
                            o.getTimeWindowStart() != null ? o.getTimeWindowStart().toInstant().toString() : null,
                            o.getTimeWindowEnd() != null ? o.getTimeWindowEnd().toInstant().toString() : null,
                            completed,
                            (double) o.effectiveServiceDurationMinutes(),
                            resolveOrderPriority(o));
                })
                .toList();
    }

    private String resolveOrderPriority(Order order) {
        return order != null && order.getPriority() != null
                ? order.getPriority().name()
                : "NORMAL";
    }

    private boolean isOrderCompleted(Order order) {
        return order.getStatus() == OrderStatus.DELIVERED
                || deliveryTaskRepository.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                        .map(t -> t.getStatus() == DeliveryTaskStatus.COMPLETED)
                        .orElse(false);
    }

    private record ExistingWaypointTiming(double cumulativeDistanceKm, double estimatedArrivalMinutes,
            int lateByMinutes) {
    }

    /**
     * Aligns dynamic remaining-stop timings (computed relative to {@code now} from
     * the driver's
     * current origin) back onto the plan's authoritative start clock
     * ({@code dispatchedAt}),
     * preserving completed stop metrics and recomputing time-window lateness.
     */
    private void synchronizeActivePlanStops(
            DispatchPlan plan,
            List<BatchOptimizationResponse.OrderedStop> rawStops,
            Order newlyInsertedOrder,
            double remainingDistanceKm,
            double remainingDurationMinutes,
            Instant now) {
        if (rawStops == null) {
            return;
        }
        Instant planStart = plan.getDispatchedAt() != null
                ? plan.getDispatchedAt()
                : (plan.getCreatedAt() != null ? plan.getCreatedAt() : now);
        double anchorOffsetMinutes = computeAnchorOffsetMinutes(plan, now);

        Map<String, ExistingWaypointTiming> existingTimings = readExistingWaypointTimings(plan.getRouteWaypoints());
        Map<String, Order> ordersById = new LinkedHashMap<>();
        plan.getOrders().forEach(o -> ordersById.put(o.getId().toString(), o));
        if (newlyInsertedOrder != null) {
            ordersById.put(newlyInsertedOrder.getId().toString(), newlyInsertedOrder);
        }

        List<BatchOptimizationResponse.OrderedStop> synced = new ArrayList<>(rawStops.size());
        double completedDistanceOffsetKm = 0.0;
        double prevDist = 0.0;
        double prevEta = 0.0;
        int stopIndex = 1;

        for (BatchOptimizationResponse.OrderedStop stop : rawStops) {
            Order order = ordersById.get(stop.stopId());
            boolean completed = order != null && order != newlyInsertedOrder && isOrderCompleted(order);
            ExistingWaypointTiming prevSnapshot = existingTimings.get(stop.stopId());

            double distKm;
            double etaMinutes;
            int lateByMinutes;

            if (completed) {
                distKm = prevSnapshot != null ? Math.max(prevDist, prevSnapshot.cumulativeDistanceKm()) : prevDist;
                double savedEta = prevSnapshot != null ? prevSnapshot.estimatedArrivalMinutes() : prevEta;
                etaMinutes = Math.clamp(savedEta, prevEta, Math.max(prevEta, anchorOffsetMinutes));
                lateByMinutes = prevSnapshot != null ? Math.max(0, prevSnapshot.lateByMinutes()) : 0;
                completedDistanceOffsetKm = distKm;
            } else {
                distKm = Math.max(prevDist,
                        roundThreeDecimals(completedDistanceOffsetKm + Math.max(0.0, stop.cumulativeDistanceKm())));
                etaMinutes = Math.max(prevEta,
                        roundOneDecimal(anchorOffsetMinutes + Math.max(0.0, stop.estimatedArrivalMinutes())));
                Instant arrivalAt = planStart.plusMillis(Math.round(etaMinutes * 60_000.0));
                if (order != null && order.getTimeWindowEnd() != null) {
                    long lateMillis = Duration.between(order.getTimeWindowEnd().toInstant(), arrivalAt).toMillis();
                    lateByMinutes = lateMillis > 0 ? (int) Math.ceil(lateMillis / 60_000.0) : 0;
                } else {
                    lateByMinutes = Math.max(0, stop.lateByMinutes());
                }
            }

            synced.add(new BatchOptimizationResponse.OrderedStop(
                    stopIndex++,
                    stop.stopId(),
                    stop.location(),
                    distKm,
                    etaMinutes,
                    lateByMinutes));
            prevDist = distKm;
            prevEta = etaMinutes;
        }

        double totalDistKm = Math.max(prevDist,
                roundThreeDecimals(completedDistanceOffsetKm + Math.max(0.0, remainingDistanceKm)));
        int totalDurationMin = Math.max(
                (int) Math.ceil(prevEta),
                (int) Math.ceil(anchorOffsetMinutes + Math.max(0.0, remainingDurationMinutes)));

        plan.setTotalDistanceKm(BigDecimal.valueOf(totalDistKm));
        plan.setEstimatedDurationMinutes(totalDurationMin);
        plan.setRouteWaypoints(serializeStopWaypoints(synced));
    }

    private double computeAnchorOffsetMinutes(DispatchPlan plan, Instant now) {
        Instant start = plan.getDispatchedAt() != null ? plan.getDispatchedAt() : plan.getCreatedAt();
        if (start == null || now == null || !now.isAfter(start)) {
            return 0.0;
        }
        return Duration.between(start, now).toMillis() / 60_000.0;
    }

    private Map<String, ExistingWaypointTiming> readExistingWaypointTimings(String rawWaypoints) {
        Map<String, ExistingWaypointTiming> timings = new LinkedHashMap<>();
        if (rawWaypoints == null || rawWaypoints.isBlank()) {
            return timings;
        }
        try {
            JsonNode nodes = objectMapper.readTree(rawWaypoints);
            if (nodes != null && nodes.isArray()) {
                for (JsonNode node : nodes) {
                    String stopId = node.path("stop_id").asText(null);
                    if (stopId == null || stopId.isBlank()) {
                        continue;
                    }
                    double dist = node.path("cumulative_distance_km").isNumber()
                            ? node.path("cumulative_distance_km").asDouble()
                            : 0.0;
                    double eta = node.path("estimated_arrival_minutes").isNumber()
                            ? node.path("estimated_arrival_minutes").asDouble()
                            : 0.0;
                    int late = node.path("late_by_minutes").isNumber()
                            ? node.path("late_by_minutes").asInt()
                            : 0;
                    timings.put(stopId, new ExistingWaypointTiming(dist, eta, late));
                }
            }
        } catch (JsonProcessingException ignored) {
        }
        return timings;
    }

    private static double roundOneDecimal(double value) {
        return Math.round(value * 10.0) / 10.0;
    }

    private static double roundThreeDecimals(double value) {
        return Math.round(value * 1000.0) / 1000.0;
    }

    private void applyUpdatedStopSequence(
            DispatchPlan plan,
            List<BatchOptimizationResponse.OrderedStop> orderedStops,
            Order newlyInsertedOrder) {
        Map<String, Order> ordersById = new LinkedHashMap<>();
        plan.getOrders().forEach(order -> ordersById.put(order.getId().toString(), order));
        if (newlyInsertedOrder != null) {
            ordersById.put(newlyInsertedOrder.getId().toString(), newlyInsertedOrder);
        }

        Set<String> returnedIds = new HashSet<>();
        if (orderedStops == null || orderedStops.size() != ordersById.size()
                || orderedStops.stream()
                        .anyMatch(stop -> !ordersById.containsKey(stop.stopId()) || !returnedIds.add(stop.stopId()))) {
            throw new AppException(ErrorCode.OPERATIONS_NOT_READY);
        }

        int stopIndex = 1;
        for (BatchOptimizationResponse.OrderedStop stop : orderedStops) {
            Order order = ordersById.get(stop.stopId());
            if (order == newlyInsertedOrder) {
                plan.addOrder(order, stopIndex);
            } else {
                order.setPlanStopIndex(stopIndex);
            }
            stopIndex++;
        }
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private UUID selectAlternativeDriver(UUID tenantId, UUID excludeDriverId) {
        return selectAlternativeDriver(tenantId, excludeDriverId, java.util.Set.of());
    }

    private UUID selectAlternativeDriver(
            UUID tenantId,
            UUID excludeDriverId,
            java.util.Set<UUID> ineligibleDriverIds) {
        try {
            OperationalReadinessService.FleetState fleet = operationalReadinessService.fleetState(tenantId);
            if (fleet.available() && !fleet.drivers().isEmpty()) {
                for (Map<String, Object> driver : fleet.drivers()) {
                    Object rawId = driver.get("user_id") != null ? driver.get("user_id") : driver.get("driver_id");
                    if (rawId != null) {
                        UUID candidate = UUID.fromString(String.valueOf(rawId));
                        if (!candidate.equals(excludeDriverId) && !ineligibleDriverIds.contains(candidate)) {
                            return candidate;
                        }
                    }
                }
            }
        } catch (Exception ex) {
            log.warn("Could not fetch candidate driver for tenant {}: {}", tenantId, ex.getMessage());
        }
        return null;
    }

    private int resolveMaxOrdersPerDriver(Tenant tenant) {
        return (tenant != null
                && tenant.getDispatchConfig() != null
                && tenant.getDispatchConfig().getMaxOrdersPerDriver() != null)
                        ? tenant.getDispatchConfig().getMaxOrdersPerDriver()
                        : 5;
    }

    private DispatchPlan loadPlan(UUID planId) {
        return dispatchPlanRepository.findById(planId)
                .orElseThrow(() -> new AppException(ErrorCode.PLAN_NOT_FOUND));
    }

    private String pickupOriginKey(Order order) {
        if (order.getPickupLocation() != null && order.getPickupLocation().getId() != null) {
            return order.getPickupLocation().getId().toString();
        }
        double lat = order.getPickupLat() != null ? order.getPickupLat() : 0.0;
        double lng = order.getPickupLng() != null ? order.getPickupLng() : 0.0;
        return String.format(java.util.Locale.ROOT, "%.5f:%.5f", lat, lng);
    }

    private LocationPoint resolveDepot(Tenant tenant, List<Order> orders) {
        Order ref = (orders != null && !orders.isEmpty()) ? orders.get(0) : null;
        if (ref != null && ref.getPickupLocation() != null) {
            var loc = ref.getPickupLocation();
            if (loc.getLat() != null && loc.getLng() != null) {
                return new LocationPoint(
                        loc.getLat(),
                        loc.getLng(),
                        loc.getAddress() != null && !loc.getAddress().isBlank()
                                ? loc.getAddress()
                                : "");
            }
        }
        Double lat = (ref != null && ref.getPickupLat() != null) ? ref.getPickupLat() : 10.7769;
        Double lng = (ref != null && ref.getPickupLng() != null) ? ref.getPickupLng() : 106.7009;
        String address = (ref != null && ref.getPickupAddress() != null && !ref.getPickupAddress().isBlank())
                ? ref.getPickupAddress()
                : "";
        return new LocationPoint(lat, lng, address);
    }

    private LocationPoint resolvePlanOrigin(DispatchPlan plan, Double driverLat, Double driverLng) {
        List<Order> ordered = plan.getOrdersInStopOrder();
        LocationPoint depot = resolveDepot(plan.getTenant(), ordered);
        if (driverLat != null && driverLng != null && Double.isFinite(driverLat) && Double.isFinite(driverLng)) {
            return new LocationPoint(driverLat, driverLng, depot.address());
        }
        if (trackingSimulationService != null && plan.getDriverId() != null) {
            var livePos = trackingSimulationService.getLatestDriverPosition(plan.getDriverId());
            if (livePos.isPresent()
                    && Double.isFinite(livePos.get().lat())
                    && Double.isFinite(livePos.get().lng())) {
                return new LocationPoint(livePos.get().lat(), livePos.get().lng(), depot.address());
            }
        }
        for (int i = ordered.size() - 1; i >= 0; i--) {
            Order candidate = ordered.get(i);
            if (isOrderCompleted(candidate)
                    && candidate.getDeliveryLat() != null
                    && candidate.getDeliveryLng() != null
                    && Double.isFinite(candidate.getDeliveryLat())
                    && Double.isFinite(candidate.getDeliveryLng())) {
                return new LocationPoint(
                        candidate.getDeliveryLat(),
                        candidate.getDeliveryLng(),
                        candidate.getDeliveryAddress() != null && !candidate.getDeliveryAddress().isBlank()
                                ? candidate.getDeliveryAddress()
                                : depot.address());
            }
        }
        return depot;
    }

    private BatchOptimizationRequest buildRoutingRequest(
            Tenant tenant, List<Order> orders, int vehicleCount, int maxStopsPerVehicle, Instant departure) {
        LocationPoint depot = resolveDepot(tenant, orders);

        List<StopItem> stops = orders.stream().map(o -> new StopItem(
                o.getId().toString(),
                o.getRecipientName(),
                new LocationPoint(o.getDeliveryLat(), o.getDeliveryLng(), o.getDeliveryAddress()),
                o.getWeightKg() != null ? o.getWeightKg() : 0.0,
                o.getTimeWindowStart() != null ? o.getTimeWindowStart().toInstant().toString() : null,
                o.getTimeWindowEnd() != null ? o.getTimeWindowEnd().toInstant().toString() : null,
                (double) o.effectiveServiceDurationMinutes(),
                resolveOrderPriority(o))).toList();

        double timeWeight = 0.5;
        double costWeight = 0.5;
        if (tenant.getOptimizationWeights() != null) {
            if (tenant.getOptimizationWeights().getTimeWeight() != null) {
                timeWeight = tenant.getOptimizationWeights().getTimeWeight();
            }
            if (tenant.getOptimizationWeights().getCostWeight() != null) {
                costWeight = tenant.getOptimizationWeights().getCostWeight();
            }
        }

        return new BatchOptimizationRequest(
                depot,
                stops,
                "auto",
                timeWeight,
                costWeight,
                Math.max(1, vehicleCount),
                Math.max(1, maxStopsPerVehicle),
                departure != null ? departure.toString() : null);
    }

    private List<String> readOptimizedStopIds(DispatchPlan plan) {
        String waypoints = plan.getRouteWaypoints();
        if (waypoints != null) {
            try {
                JsonNode optimizedIds = objectMapper.readTree(waypoints).path(0).path(OPTIMIZED_STOP_IDS);
                if (optimizedIds.isArray() && !optimizedIds.isEmpty()) {
                    List<String> ids = new ArrayList<>(optimizedIds.size());
                    optimizedIds.forEach(id -> ids.add(id.asText()));
                    return ids;
                }
            } catch (JsonProcessingException ex) {
                log.warn("Could not read optimized stop order for plan {}", plan.getId());
            }
        }
        return plan.getOrdersInStopOrder().stream().map(order -> order.getId().toString()).toList();
    }

    private String withOptimizedStopIds(String waypoints, List<String> optimizedIds) {
        if (waypoints == null) {
            return null;
        }
        try {
            JsonNode points = objectMapper.readTree(waypoints);
            if (points.path(0) instanceof ObjectNode first) {
                // Keep the waypoint array compatible with readers of the current stops and
                // times.
                if (!optimizedIds.isEmpty()) {
                    first.set(OPTIMIZED_STOP_IDS, objectMapper.valueToTree(optimizedIds));
                    return points.toString();
                }
                if (first.remove(OPTIMIZED_STOP_IDS) != null) {
                    return points.toString();
                }
            }
        } catch (JsonProcessingException ex) {
            log.warn("Could not save optimized stop order: {}", ex.getMessage());
        }
        return waypoints;
    }

    private String serializeStopWaypoints(List<BatchOptimizationResponse.OrderedStop> stops) {
        try {
            return objectMapper.writeValueAsString(stops != null ? stops : List.of());
        } catch (JsonProcessingException e) {
            log.warn("Failed to serialize route waypoints: {}", e.getMessage());
            return "[]";
        }
    }

    private String serializeOrdersAsWaypoints(Tenant tenant, List<Order> orders, double startOffsetMinutes) {
        try {
            List<Map<String, Object>> stops = new ArrayList<>();
            LocationPoint depot = resolveDepot(tenant, orders);
            double prevLat = depot.lat();
            double prevLng = depot.lng();
            double cumulativeDistKm = 0.0;
            double cumulativeMinutes = Math.max(0.0, startOffsetMinutes);
            int idx = 1;
            for (Order o : orders) {
                double curLat = o.getDeliveryLat() != null ? o.getDeliveryLat() : prevLat;
                double curLng = o.getDeliveryLng() != null ? o.getDeliveryLng() : prevLng;
                double legKm = haversineKm(prevLat, prevLng, curLat, curLng) * 1.3;
                cumulativeDistKm += legKm;
                cumulativeMinutes += (legKm / 28.0) * 60.0;
                Map<String, Object> stopNode = new LinkedHashMap<>();
                stopNode.put("stop_index", idx++);
                stopNode.put("stop_id", o.getId().toString());
                stopNode.put("location", Map.of(
                        "lat", curLat,
                        "lng", curLng,
                        "address", o.getDeliveryAddress() != null ? o.getDeliveryAddress() : ""));
                stopNode.put("cumulative_distance_km", roundThreeDecimals(cumulativeDistKm));
                stopNode.put("estimated_arrival_minutes", roundOneDecimal(cumulativeMinutes));
                stopNode.put("late_by_minutes", 0);
                stops.add(stopNode);
                cumulativeMinutes += o.effectiveServiceDurationMinutes();
                prevLat = curLat;
                prevLng = curLng;
            }
            return objectMapper.writeValueAsString(stops);
        } catch (JsonProcessingException e) {
            return "[]";
        }
    }

    private double estimateRouteDistanceKm(Tenant tenant, List<Order> orders) {
        if (orders == null || orders.isEmpty()) {
            return 0.0;
        }
        LocationPoint depot = resolveDepot(tenant, orders);
        double totalKm = 0.0;
        double prevLat = depot.lat();
        double prevLng = depot.lng();
        for (Order o : orders) {
            double curLat = o.getDeliveryLat() != null ? o.getDeliveryLat() : prevLat;
            double curLng = o.getDeliveryLng() != null ? o.getDeliveryLng() : prevLng;
            totalKm += haversineKm(prevLat, prevLng, curLat, curLng);
            prevLat = curLat;
            prevLng = curLng;
        }
        return Math.round(totalKm * 100.0) / 100.0;
    }

    private static double haversineKm(double lat1, double lon1, double lat2, double lon2) {
        final double R = 6371.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                        * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    private void publishOutboxEvent(DispatchPlan plan, String eventType) {
        publishOutboxEvent(plan, eventType, false);
    }

    private void publishOutboxEvent(DispatchPlan plan, String eventType, boolean orderAdded) {
        Map<String, Object> payload = buildPlanEventPayload(plan);
        if (orderAdded) {
            payload.put("order_added", true);
        }
        OutboxEvent event = OutboxEvent.builder()
                .eventId(UUID.randomUUID())
                .aggregateType("DispatchPlan")
                .aggregateId(plan.getId())
                .eventType(eventType)
                .payload(payload)
                .build();
        outboxEventRepository.save(event);
    }

    private Map<String, Object> buildPlanEventPayload(DispatchPlan plan) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("plan_id", plan.getId().toString());
        payload.put("tenant_id", plan.getTenant().getId().toString());
        payload.put("plan_status", plan.getPlanStatus().name());
        payload.put("driver_id", plan.getDriverId() != null ? plan.getDriverId().toString() : null);
        payload.put("total_distance_km", plan.getTotalDistanceKm());
        payload.put("estimated_duration_minutes", plan.getEstimatedDurationMinutes());
        payload.put("order_count", plan.getOrders().size());
        return payload;
    }

    private void recordStatusChange(
            Order order,
            OrderStatus from,
            OrderStatus to,
            UUID actorId,
            String role,
            String reason) {
        if (statusHistory != null) {
            statusHistory.record(order, from, to, actorId, role, reason);
        }
    }
}
