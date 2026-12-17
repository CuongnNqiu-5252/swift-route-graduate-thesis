package com.swiftroute.orderservice.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import com.swiftroute.orderservice.dto.event.DeliveryCompletedEvent;
import com.swiftroute.orderservice.dto.request.UpdateDeliveryTaskRequest;
import com.swiftroute.orderservice.dto.response.DriverDeliveryTaskResponse;
import com.swiftroute.orderservice.entity.AuditLog;
import com.swiftroute.orderservice.entity.DeliveryAttempt;
import com.swiftroute.orderservice.entity.DeliveryTask;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.enums.DeliveryTaskStatus;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PlanStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.AuditLogRepository;
import com.swiftroute.orderservice.repository.DeliveryAttemptRepository;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.OutboxEventRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class DeliveryExecutionService {
    private static final ZoneId DELIVERY_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final EnumSet<DeliveryTaskStatus> ACTIVE = EnumSet.of(
            DeliveryTaskStatus.OUT_FOR_DELIVERY);

    private final DeliveryTaskRepository tasks;
    private final DeliveryAttemptRepository attempts;
    private final OrderRepository orders;
    private final AuditLogRepository auditLogs;
    private final OutboxEventRepository outboxEvents;
    private final DispatchPlanRepository dispatchPlans;
    private final RecipientDeliveryEvents recipientDeliveryEvents;
    private final DeliveryProofService proof;
    @org.springframework.beans.factory.annotation.Autowired
    private TenantCustomFieldService customFields;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private OrderStatusHistoryRecorder statusHistory;
    @Value("${recipient-notifications.delivery-started.enabled:false}")
    private boolean deliveryStartedEventEnabled;

    @Transactional
    public DeliveryTask assign(Order order, UUID driverId) {
        return tasks.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                .map(task -> {
                    if (task.getStatus() == DeliveryTaskStatus.COMPLETED) {
                        throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
                    }
                    task.setDriverId(driverId);
                    task.setStatus(DeliveryTaskStatus.OUT_FOR_DELIVERY);
                    task.setUpdatedAt(Instant.now());
                    return task;
                })
                .orElseGet(() -> tasks.save(DeliveryTask.builder()
                        .order(order)
                        .tenantId(order.getTenant().getId())
                        .driverId(driverId)
                        .taskType("DELIVERY")
                        .status(DeliveryTaskStatus.OUT_FOR_DELIVERY)
                        .build()));
    }

    @Transactional
    public DeliveryTask markDeliveryTaskFailed(Order order, UUID driverId) {
        UUID effectiveDriver = driverId != null ? driverId : order.getAssignedDriverId();
        if (effectiveDriver == null) {
            return tasks.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                    .map(task -> {
                        if (task.getStatus() == DeliveryTaskStatus.OUT_FOR_DELIVERY) {
                            task.setStatus(DeliveryTaskStatus.FAILED);
                            task.setUpdatedAt(Instant.now());
                            return tasks.save(task);
                        }
                        return task;
                    })
                    .orElse(null);
        }
        DeliveryTask task = tasks.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                .orElseGet(() -> DeliveryTask.builder()
                        .order(order)
                        .tenantId(order.getTenant().getId())
                        .driverId(effectiveDriver)
                        .taskType("DELIVERY")
                        .build());
        task.setStatus(DeliveryTaskStatus.FAILED);
        task.setUpdatedAt(Instant.now());
        return tasks.save(task);
    }

    @Transactional
    public DeliveryTask resumeDeliveryAfterIncident(Order order, UUID driverId) {
        UUID effectiveDriver = driverId != null ? driverId : order.getAssignedDriverId();
        DeliveryTask task = tasks.findByOrder_IdAndTaskType(order.getId(), "DELIVERY")
                .orElseGet(() -> DeliveryTask.builder()
                        .order(order)
                        .tenantId(order.getTenant().getId())
                        .driverId(effectiveDriver)
                        .taskType("DELIVERY")
                        .build());
        if (task.getStatus() == DeliveryTaskStatus.FAILED) {
            task.setStatus(DeliveryTaskStatus.OUT_FOR_DELIVERY);
            task.setUpdatedAt(Instant.now());
        }
        return tasks.save(task);
    }

    @Transactional(readOnly = true)
    public List<DriverDeliveryTaskResponse> activeForDriver(UUID driverId, String role, UUID tenantId) {
        requireDriver(role);
        if (tenantId == null) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        return withDefinitions(activeTasks(driverId).filter(task -> tenantId.equals(task.getTenantId())));
    }

    private Stream<DeliveryTask> activeTasks(UUID driverId) {
        return tasks.findByDriverIdAndStatusIn(driverId, ACTIVE).stream()
                .filter(this::matchesCurrentDispatchPlan)
                .filter(task -> task.getOrder().getStatus() != OrderStatus.CANCELLED);
    }

    private List<DriverDeliveryTaskResponse> withDefinitions(Stream<DeliveryTask> tasks) {
        var byTenant = new java.util.HashMap<UUID, List<com.swiftroute.orderservice.entity.TenantCustomField>>();
        return tasks.map(task -> DriverDeliveryTaskResponse.from(task,
                byTenant.computeIfAbsent(task.getTenantId(), customFields::list))).toList();
    }

    @Transactional(readOnly = true)
    public List<DriverDeliveryTaskResponse> tasksForDriverToday(UUID driverId, String role, UUID tenantId) {
        requireDriver(role);
        if (tenantId == null) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        Instant startOfDay = LocalDate.now(DELIVERY_ZONE).atStartOfDay(DELIVERY_ZONE).toInstant();
        var active = activeTasks(driverId).filter(task -> tenantId.equals(task.getTenantId()));
        var completed = tasks.findByTenantIdAndDriverIdAndStatusAndUpdatedAtGreaterThanEqualOrderByUpdatedAtDesc(
                tenantId, driverId, DeliveryTaskStatus.COMPLETED, startOfDay)
                .stream();
        return withDefinitions(Stream.concat(active, completed));
    }

    @Transactional
    public DeliveryTask update(UUID taskId, UUID driverId, String role, UpdateDeliveryTaskRequest request,
            MultipartFile signature) {
        requireDriver(role);
        UUID orderId = tasks.findOrderId(taskId).orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        Order order = orders.findForUpdate(orderId).orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        DeliveryTask task = tasks.findById(taskId).orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        com.swiftroute.orderservice.security.TenantRequestInterceptor.assertRequestTenant(task.getTenantId());
        if (!task.getDriverId().equals(driverId)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }

        DeliveryTaskStatus previous = task.getStatus();
        if (order.getStatus() == OrderStatus.CANCELLED) {
            throw new AppException(ErrorCode.ORDER_ALREADY_CANCELLED);
        }
        if (!matchesCurrentDispatchPlan(task)) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }
        if (task.getOrder().getAssignedDriverId() != null
                && !driverId.equals(task.getOrder().getAssignedDriverId())) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        if (previous == request.status()) {
            if (previous == DeliveryTaskStatus.OUT_FOR_DELIVERY) {
                applyOrderState(order, driverId, request);
                orders.save(order);
            }
            return task;
        }
        if (!allowed(previous, request.status())) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }
        if (request.status() == DeliveryTaskStatus.FAILED
                && (request.failureReason() == null || request.failureReason().isBlank())) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        boolean delivered = request.status() == DeliveryTaskStatus.COMPLETED;
        int attemptNumber = attempts.maxAttemptNumber(orderId) + 1;
        var evidence = proof.store(order, attemptNumber, delivered, request.notes(),
                request.proofUrl() == null ? List.of() : List.of(request.proofUrl()),
                request.deliveryProof(), signature);
        Instant confirmedAt = Instant.now();
        DeliveryAttempt attempt = DeliveryAttempt.builder()
                .order(order)
                .task(task)
                .tenantId(task.getTenantId())
                .attemptNumber(attemptNumber)
                .outcome(delivered ? "SUCCESS" : "FAILED")
                .failureReason(request.failureReason())
                .notes(evidence.notes())
                .proofUrl(evidence.firstPhoto())
                .signaturePublicId(evidence.signatureId())
                .actualRecipientName(evidence.recipient())
                .lat(evidence.lat())
                .lng(evidence.lng())
                .completedBy(driverId)
                .completedAt(confirmedAt)
                .build();
        attempts.save(attempt);

        request = new UpdateDeliveryTaskRequest(request.status(), request.failureReason(), evidence.notes(),
                evidence.firstPhoto(), request.deliveryProof());
        task.setStatus(request.status());
        task.setUpdatedAt(confirmedAt);
        applyOrderState(order, driverId, request);
        if (deliveryStartedEventEnabled && request.status() == DeliveryTaskStatus.OUT_FOR_DELIVERY) {
            publishDeliveryStarted(task, order);
        }
        if (delivered) {
            publishDeliveryCompleted(task, order);
        }
        recipientDeliveryEvents.recordResult(attempt);
        orders.save(order);
        audit(task, previous, request, driverId);
        checkAndCompleteDispatchPlan(task);

        return task;
    }

    private void checkAndCompleteDispatchPlan(DeliveryTask task) {
        UUID planId = task.getDispatchPlanId();
        if (planId == null && task.getOrder() != null) {
            planId = task.getOrder().getPlanId();
        }
        completeDeliveryPlanIfFinished(planId);
    }

    public void completeDeliveryPlanIfFinished(Order order) {
        if (order != null) {
            completeDeliveryPlanIfFinished(order.getPlanId());
        }
    }

    public void completeDeliveryPlanIfFinished(UUID planId) {
        if (planId == null) {
            return;
        }
        dispatchPlans.findById(planId).ifPresent(plan -> {
            if (plan.getPlanStatus() != PlanStatus.DISPATCHED) {
                return;
            }
            List<DeliveryTask> planTasks = tasks.findByDispatchPlanId(plan.getId());
            if (planTasks.isEmpty()) {
                return;
            }
            boolean allTerminal = planTasks.stream()
                    .allMatch(t -> t.getStatus() == DeliveryTaskStatus.COMPLETED
                            || t.getStatus() == DeliveryTaskStatus.FAILED
                            || t.getStatus() == DeliveryTaskStatus.CANCELLED);
            if (allTerminal) {
                plan.complete();
                dispatchPlans.save(plan);
                publishPlanCompleted(plan);
            }
        });
    }

    private void publishPlanCompleted(DispatchPlan plan) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("plan_id", plan.getId().toString());
        payload.put("tenant_id", plan.getTenant().getId().toString());
        payload.put("plan_status", plan.getPlanStatus().name());
        payload.put("driver_id", plan.getDriverId() != null ? plan.getDriverId().toString() : null);
        payload.put("completed_at", Instant.now().toString());

        outboxEvents.save(OutboxEvent.builder()
                .eventId(UUID.randomUUID())
                .aggregateType("DispatchPlan")
                .aggregateId(plan.getId())
                .eventType("plan.completed")
                .payload(payload)
                .build());
    }

    private void publishDeliveryStarted(DeliveryTask task, Order order) {
        UUID eventId = UUID.randomUUID();
        outboxEvents.save(OutboxEvent.builder()
                .eventId(eventId)
                .aggregateType("DELIVERY_TASK")
                .aggregateId(task.getId())
                .eventType(RecipientDeliveryEvents.STARTED)
                .payload(Map.of(
                        "event_id", eventId.toString(),
                        "tenant_id", task.getTenantId().toString(),
                        "order_id", order.getId().toString(),
                        "delivery_task_id", task.getId().toString(),
                        "started_at", task.getUpdatedAt().toString()))
                .build());
    }

    private void publishDeliveryCompleted(DeliveryTask task, Order order) {
        UUID eventId = UUID.randomUUID();
        Instant completedAt = task.getUpdatedAt();
        DeliveryCompletedEvent payload = new DeliveryCompletedEvent(
                eventId,
                order.getId(),
                task.getId(),
                task.getTenantId(),
                task.getDriverId(),
                order.getPickupLat(),
                order.getPickupLng(),
                order.getDeliveryLat(),
                order.getDeliveryLng(),
                order.getWeightKg(),
                completedAt,
                order.getExternalOrderCode(),
                order.getRecipientName(),
                order.getDeliveryAddress());
        outboxEvents.save(OutboxEvent.builder()
                .eventId(eventId)
                .aggregateType("DELIVERY_TASK")
                .aggregateId(task.getId())
                .eventType("order.delivery_completed.v1")
                .payload(payload)
                .build());
    }

    private void applyOrderState(
            Order order,
            UUID driverId,
            UpdateDeliveryTaskRequest request) {
        OrderStatus previous = order.getStatus();
        if (order.getAssignedDriverId() == null || !order.getAssignedDriverId().equals(driverId)) {
            order.setAssignedDriverId(driverId);
        }
        if (request.status() == DeliveryTaskStatus.OUT_FOR_DELIVERY) {
            order.setStatus(OrderStatus.IN_TRANSIT);
        }
        if (request.status() == DeliveryTaskStatus.COMPLETED) {
            order.setStatus(OrderStatus.DELIVERED);
        }
        if (request.status() == DeliveryTaskStatus.FAILED) {
            order.setStatus(OrderStatus.FAILED);
        }
        order.setUpdatedAt(Instant.now());
        recordStatusChange(order, previous, order.getStatus(), driverId, "DRIVER",
                buildTransitionReason(request, order.getStatus()));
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

    private static String buildTransitionReason(
            UpdateDeliveryTaskRequest request,
            OrderStatus targetStatus) {
        if (targetStatus == OrderStatus.FAILED) {
            if (request.notes() != null && !request.notes().isBlank()) {
                return request.failureReason() + ": " + request.notes().trim();
            }
            return request.failureReason();
        }
        if (request.notes() != null && !request.notes().isBlank()) {
            return request.notes().trim();
        }
        return switch (targetStatus) {
            case IN_TRANSIT -> "Tài xế bắt đầu giao hàng";
            case DELIVERED -> "Tài xế xác nhận giao hàng thành công";
            case RETURNING -> "Cập nhật trạng thái hoàn hàng";
            case PLANNED -> "Tài xế xác nhận tiếp nhận đơn";
            default -> "Cập nhật tiến độ giao hàng (" + request.status().name() + ")";
        };
    }

    private void audit(
            DeliveryTask task,
            DeliveryTaskStatus previous,
            UpdateDeliveryTaskRequest request,
            UUID driverId) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("orderId", task.getOrder().getId().toString());
        details.put("taskType", task.getTaskType());
        details.put("from", previous.name());
        details.put("to", request.status().name());
        if (request.notes() != null && !request.notes().isBlank()) {
            details.put("notes", request.notes());
        }
        if (request.failureReason() != null && !request.failureReason().isBlank()) {
            details.put("failureReason", request.failureReason());
        }
        auditLogs.save(AuditLog.builder()
                .tenantId(task.getTenantId())
                .aggregateType("DELIVERY_TASK")
                .aggregateId(task.getId())
                .action("STATUS_CHANGED")
                .actorId(driverId)
                .details(details)
                .build());
    }

    private boolean matchesCurrentDispatchPlan(DeliveryTask task) {
        UUID assignedDriverId = task.getOrder().getAssignedDriverId();
        if (assignedDriverId == null || !assignedDriverId.equals(task.getDriverId())) {
            return false;
        }
        return task.getDispatchPlanId() == null
                || task.getDispatchPlanId().equals(task.getOrder().getPlanId());
    }

    private boolean allowed(DeliveryTaskStatus from, DeliveryTaskStatus to) {
        if (from != DeliveryTaskStatus.OUT_FOR_DELIVERY) {
            return false;
        }
        return to == DeliveryTaskStatus.COMPLETED || to == DeliveryTaskStatus.FAILED;
    }

    private void requireDriver(String role) {
        if (!"DRIVER".equalsIgnoreCase(role)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
    }
}
