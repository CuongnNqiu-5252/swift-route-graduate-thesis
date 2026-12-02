package com.swiftroute.orderservice.service;

import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.dto.request.CancelOrderRequest;
import com.swiftroute.orderservice.dto.request.CreateOrderRequest;
import com.swiftroute.orderservice.dto.request.UpdateOrderRequest;
import com.swiftroute.orderservice.dto.response.OperationsQueueResponse;
import com.swiftroute.orderservice.dto.response.OrderListPageResponse;
import com.swiftroute.orderservice.dto.response.OrderResponse;
import com.swiftroute.orderservice.dto.response.PageResponse;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.PickupLocation;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.PackageCategory;
import com.swiftroute.orderservice.entity.enums.PickupLocationStatus;
import com.swiftroute.orderservice.entity.enums.TenantStatus;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.PickupLocationRepository;
import com.swiftroute.orderservice.repository.TenantRepository;
import com.swiftroute.orderservice.service.planning.DispatchOrchestrationService;

import jakarta.persistence.criteria.JoinType;
import jakarta.persistence.criteria.Predicate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Toàn bộ Business Logic của Order Service (Vận đơn giao hàng bưu kiện).
 * Controller chỉ nhận request và gọi Service, không chứa business logic.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class OrderService {

    private final OrderRepository orderRepository;
    private final TenantRepository tenantRepository;
    private final PickupLocationRepository pickupLocationRepository;
    private final DeliveryZoneService deliveryZoneService;
    @org.springframework.beans.factory.annotation.Autowired
    private OperationalReadinessService operationalReadiness;
    @org.springframework.beans.factory.annotation.Autowired
    private DispatchOrchestrationService dispatchOrchestration;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private OrderStatusHistoryRecorder statusHistory;
    private final TenantCustomFieldService customFields;

    /**
     * Tạo vận đơn giao hàng mới (Delivery Waybill).
     *
     * Phù hợp với mô hình SaaS Vận hành Giao hàng:
     * - Không bắt buộc người nhận phải có tài khoản auth.
     * - Hàng hóa được ghi nhận trực tiếp bằng mô tả và snapshot tài chính của vận
     * đơn.
     * - Tự động sinh mã tra cứu công khai tracking_token.
     * - Trạng thái khởi tạo: PAID (sẵn sàng điều phối) để có thể lập kế hoạch tuyến
     * đường ngay.
     *
     * @param request            DTO tạo vận đơn
     * @param creatorUserId      UUID người tạo (từ JWT subject đã xác thực)
     * @param tenantIdFromHeader UUID doanh nghiệp (từ context JWT/tenant đã xác
     *                           thực)
     */
    @Transactional
    public OrderResponse createOrder(CreateOrderRequest request,
            UUID creatorUserId,
            UUID tenantIdFromHeader) {
        return createOrder(request, creatorUserId, tenantIdFromHeader, null);
    }

    @Transactional
    public OrderResponse createOrder(CreateOrderRequest request,
            UUID creatorUserId,
            UUID tenantIdFromHeader,
            String creatorRole) {

        if ("DRIVER".equalsIgnoreCase(creatorRole)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }

        Tenant tenant = tenantRepository.findById(tenantIdFromHeader)
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND));

        if (tenant.getStatus() == TenantStatus.SUSPENDED) {
            throw new AppException(ErrorCode.TENANT_SUSPENDED);
        }
        if (tenant.getStatus() == TenantStatus.PENDING) {
            throw new AppException(ErrorCode.TENANT_PENDING);
        }
        if (tenant.getStatus() == TenantStatus.REJECTED) {
            throw new AppException(ErrorCode.TENANT_REJECTED);
        }

        operationalReadiness.requireCreation(tenant);
        var customValues = customFields.createValues(tenant.getId(), request.customFields());

        // Validate time window: end must be strictly after start
        if (!request.hasValidTimeWindow()) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        // Enforce active tenant delivery zone before creating the order
        if (request.deliveryLat() != null && request.deliveryLng() != null) {
            deliveryZoneService.validateDeliveryLocation(
                    tenant.getId(),
                    request.deliveryLat(),
                    request.deliveryLng());
        }

        // Xác định điểm lấy hàng (Pickup Location)
        PickupLocation pickupLocation = null;
        Double pickupLat = request.pickupLat();
        Double pickupLng = request.pickupLng();
        String pickupAddress = request.pickupAddress();

        if (request.pickupLocationId() != null) {
            pickupLocation = pickupLocationRepository.findByIdAndTenantId(request.pickupLocationId(), tenant.getId())
                    .orElseThrow(() -> new AppException(ErrorCode.PICKUP_LOCATION_NOT_FOUND));
            if (pickupLocation.getStatus() != PickupLocationStatus.ACTIVE) {
                throw new AppException(ErrorCode.PICKUP_LOCATION_INACTIVE);
            }
            if (pickupLat == null)
                pickupLat = pickupLocation.getLat();
            if (pickupLng == null)
                pickupLng = pickupLocation.getLng();
            if (pickupAddress == null || pickupAddress.isBlank())
                pickupAddress = pickupLocation.getAddress();
        } else {
            var defaultLocOpt = pickupLocationRepository.findByTenantIdAndIsDefaultTrueAndStatus(tenant.getId(),
                    PickupLocationStatus.ACTIVE);
            if (defaultLocOpt.isPresent()) {
                pickupLocation = defaultLocOpt.get();
                if (pickupLat == null)
                    pickupLat = pickupLocation.getLat();
                if (pickupLng == null)
                    pickupLng = pickupLocation.getLng();
                if (pickupAddress == null || pickupAddress.isBlank())
                    pickupAddress = pickupLocation.getAddress();
            }
        }

        if (pickupLat == null || pickupLng == null) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        // Xác định thông tin người gửi
        String senderName = request.senderName();
        if (senderName == null || senderName.isBlank()) {
            senderName = (pickupLocation != null && pickupLocation.getContactName() != null)
                    ? pickupLocation.getContactName()
                    : tenant.getBusinessName();
        }

        String senderPhone = request.senderPhone();
        if (senderPhone == null || senderPhone.isBlank()) {
            senderPhone = (pickupLocation != null && pickupLocation.getContactPhone() != null)
                    ? pickupLocation.getContactPhone()
                    : "";
        }

        // Sinh mã tra cứu công khai URL-safe (24 ký tự)
        String trackingToken = UUID.randomUUID().toString().replace("-", "").substring(0, 24).toUpperCase(Locale.ROOT);

        Order order = Order.builder()
                .orderCode(orderRepository.nextOrderCode())
                .tenant(tenant)
                .externalOrderCode(request.externalOrderCode())
                .trackingToken(trackingToken)
                .senderName(senderName)
                .senderPhone(senderPhone)
                .recipientName(request.recipientName())
                .recipientPhone(request.recipientPhone())
                .recipientEmail(request.recipientEmail() != null && !request.recipientEmail().isBlank()
                        ? request.recipientEmail().trim()
                        : null)
                .pickupLocation(pickupLocation)
                .serviceDurationMinutes(Objects.requireNonNullElse(request.serviceDurationMinutes(),
                        Order.DEFAULT_SERVICE_DURATION_MINUTES))
                .pickupLat(pickupLat)
                .pickupLng(pickupLng)
                .pickupAddress(pickupAddress)
                .deliveryLat(request.deliveryLat())
                .deliveryLng(request.deliveryLng())
                .deliveryAddress(request.deliveryAddress())
                .timeWindowStart(request.timeWindowStart())
                .timeWindowEnd(request.timeWindowEnd())
                .weightKg(request.weightKg())
                .priority(request.priority() != null ? request.priority() : OrderPriority.NORMAL)
                .packageCategory(request.packageCategory() != null ? request.packageCategory() : PackageCategory.PARCEL)
                .packageDescription(request.packageDescription())
                .customFields(customValues)
                .notes(request.notes())
                .totalAmount(BigDecimal.ZERO)
                .status(OrderStatus.READY_FOR_DISPATCH) // Sẵn sàng để điều phối lộ trình
                .build();

        Order saved = orderRepository.saveAndFlush(order);
        recordStatusChange(saved, null, OrderStatus.READY_FOR_DISPATCH, creatorUserId, creatorRole, "Tạo vận đơn mới");
        log.info("Waybill created: orderId={}, tenantId={}, trackingToken={}, recipient={}",
                saved.getId(), tenantIdFromHeader, trackingToken, request.recipientName());

        return OrderResponse.fromEntity(saved, customFields.list(saved.getTenant().getId()));
    }

    /**
     * Lấy chi tiết một đơn hàng theo ID.
     */
    @Transactional(readOnly = true)
    public OrderResponse getOrderById(UUID orderId, UUID requesterId, String requesterRole) {
        return getOrderById(orderId, requesterId, requesterRole, null);
    }

    @Transactional(readOnly = true)
    public Map<UUID, String> getDriverOrderCodes(UUID tenantId, UUID driverId, List<UUID> ids) {
        if (tenantId == null || ids == null || ids.size() > 200) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }
        if (ids.isEmpty()) return Map.of();
        return orderRepository.findAllByTenantIdAndAssignedDriverIdAndIdIn(tenantId, driverId, ids)
                .stream().collect(Collectors.toMap(Order::getId, Order::getOrderCode));
    }

    @Transactional(readOnly = true)
    public OrderResponse getOrderById(UUID orderId, UUID requesterId, String requesterRole, UUID tenantIdFromContext) {
        Order order = orderRepository.findById(orderId)
                .orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        com.swiftroute.orderservice.security.TenantRequestInterceptor.assertRequestTenant(order.getTenant().getId());

        if ("DRIVER".equalsIgnoreCase(requesterRole)) {
            boolean isAssignedDriver = order.getAssignedDriverId() != null
                    && order.getAssignedDriverId().equals(requesterId);
            if (!isAssignedDriver) {
                throw new AppException(ErrorCode.ORDER_ACCESS_DENIED);
            }
        } else if (!List.of("SYSTEM_ADMIN", "OWNER", "TENANT_ADMIN", "OPERATOR").contains(requesterRole)) {
            boolean isTenantMember = tenantIdFromContext != null
                    && order.getTenant().getId().equals(tenantIdFromContext);
            boolean isTenantOwner = order.getTenant().getOwnerUserId() != null
                    && order.getTenant().getOwnerUserId().equals(requesterId);

            if (!isTenantMember && !isTenantOwner) {
                throw new AppException(ErrorCode.ORDER_ACCESS_DENIED);
            }
        }

        return OrderResponse.fromEntity(order, customFields.list(order.getTenant().getId()));
    }

    /**
     * Lấy danh sách đơn hàng của Tenant (quản lý đơn trên dashboard doanh nghiệp).
     */
    @Transactional(readOnly = true)
    public List<OrderResponse> getOrdersByTenant(UUID tenantId, UUID requesterId, String requesterRole) {
        assertTenantOperationsAccess(tenantId, requesterId, requesterRole);

        return orderRepository.findAllByTenantId(tenantId)
                .stream()
                .map(OrderResponse::fromEntity)
                .toList();
    }

    /**
     * Returns only the operational work queues for the caller's tenant.
     */
    @Transactional(readOnly = true)
    public OperationsQueueResponse getOperationsQueue(UUID tenantId, UUID requesterId, String requesterRole) {
        assertTenantOperationsAccess(tenantId, requesterId, requesterRole);

        // Cancelled orders are terminal and separated in Orders; FAILED and RETURNING
        // orders require intervention.
        List<Order> orders = orderRepository.findAllByTenantIdAndStatusInOrderByUpdatedAtDesc(
                tenantId,
                List.of(OrderStatus.READY_FOR_DISPATCH, OrderStatus.PLANNED, OrderStatus.IN_TRANSIT,
                        OrderStatus.FAILED, OrderStatus.RETURNING));

        return new OperationsQueueResponse(
                orders.stream().filter(order -> order.getStatus() == OrderStatus.READY_FOR_DISPATCH)
                        .map(OrderResponse::fromEntity)
                        .toList(),
                orders.stream()
                        .filter(order -> order.getStatus() == OrderStatus.PLANNED
                                || order.getStatus() == OrderStatus.IN_TRANSIT)
                        .map(OrderResponse::fromEntity).toList(),
                orders.stream()
                        .filter(order -> order.getStatus() == OrderStatus.FAILED
                                || order.getStatus() == OrderStatus.RETURNING)
                        .map(OrderResponse::fromEntity).toList());
    }

    private void assertTenantOperationsAccess(UUID tenantId, UUID requesterId, String requesterRole) {
        Tenant tenant = tenantRepository.findById(tenantId)
                .orElseThrow(() -> new AppException(ErrorCode.TENANT_NOT_FOUND));
        boolean isPrivilegedRole = List.of("SYSTEM_ADMIN", "OWNER", "TENANT_ADMIN", "OPERATOR")
                .contains(requesterRole);
        boolean isTenantOwner = tenant.getOwnerUserId() != null && tenant.getOwnerUserId().equals(requesterId);
        if (!isPrivilegedRole && !isTenantOwner) {
            throw new AppException(ErrorCode.ORDER_ACCESS_DENIED);
        }
    }

    private static final Map<String, String> ORDER_PAGE_SORT_FIELDS = Map.of(
            "created_at", "createdAt",
            "updated_at", "updatedAt",
            "time_window_start", "timeWindowStart");

    @Transactional(readOnly = true)
    public OrderListPageResponse getOrderPage(UUID tenantId, OrderStatus status, UUID pickupLocationId,
            String query, List<UUID> driverIds, int page, int size) {
        return getOrderPage(tenantId, status, pickupLocationId, query, driverIds, page, size, "created_at", "desc");
    }

    /**
     * Lấy danh sách đơn hàng phân trang có bộ lọc và sắp xếp theo ngày tháng năm.
     */
    @Transactional(readOnly = true)
    public OrderListPageResponse getOrderPage(UUID tenantId, OrderStatus status, UUID pickupLocationId,
            String query, List<UUID> driverIds, int page, int size, String sortBy, String sortDir) {
        if (tenantId == null) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        if (page < 0 || size < 1 || size > 100 || (long) page * size > Integer.MAX_VALUE
                || (query != null && query.length() > 200)) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        String normalizedSortBy = (sortBy == null || sortBy.isBlank())
                ? "created_at"
                : sortBy.strip().toLowerCase(Locale.ROOT);
        String sortProperty = ORDER_PAGE_SORT_FIELDS.get(normalizedSortBy);
        if (sortProperty == null) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        String normalizedSortDir = (sortDir == null || sortDir.isBlank())
                ? "desc"
                : sortDir.strip().toLowerCase(Locale.ROOT);
        Sort.Direction direction;
        if ("asc".equals(normalizedSortDir)) {
            direction = Sort.Direction.ASC;
        } else if ("desc".equals(normalizedSortDir)) {
            direction = Sort.Direction.DESC;
        } else {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        String search = query == null ? "" : foldOrderSearch(query.strip());
        if (search.startsWith("#")) {
            search = search.substring(1);
        }
        String pattern = "%" + search.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
        String orderCode = search.toUpperCase(Locale.ROOT);
        boolean exactOrderCode = orderCode.matches("DH-[0-9]+")
                && orderRepository.existsByTenantIdAndOrderCode(tenantId, orderCode);
        boolean searching = !search.isBlank();
        Specification<Order> filters = (order, criteria, cb) -> {
            List<Predicate> conditions = new ArrayList<>();
            conditions.add(cb.equal(order.get("tenant").get("id"), tenantId));
            if (status != null) {
                conditions.add(cb.equal(order.get("status"), status));
            }
            if (pickupLocationId != null) {
                conditions.add(cb.equal(order.get("pickupLocation").get("id"), pickupLocationId));
            }
            if (exactOrderCode) {
                conditions.add(cb.equal(order.get("orderCode"), orderCode));
            } else if (searching) {
                var pickup = order.join("pickupLocation", JoinType.LEFT);
                List<Predicate> matches = new ArrayList<>();
                for (var field : List.of(order.get("orderCode").as(String.class), order.get("externalOrderCode").as(String.class),
                        order.get("id").cast(String.class), order.get("recipientName").as(String.class),
                        order.get("pickupAddress").as(String.class), order.get("deliveryAddress").as(String.class),
                        pickup.get("name").as(String.class))) {
                    var folded = cb.function("translate", String.class, cb.lower(field),
                            cb.literal(ORDER_SEARCH_ACCENTS), cb.literal(ORDER_SEARCH_ASCII));
                    matches.add(cb.like(folded, pattern, '!'));
                }
                if (driverIds != null && !driverIds.isEmpty()) {
                    matches.add(order.get("assignedDriverId").in(driverIds));
                }
                conditions.add(cb.or(matches.toArray(Predicate[]::new)));
            }
            return cb.and(conditions.toArray(Predicate[]::new));
        };
        var result = orderRepository.findAll(filters,
                PageRequest.of(page, size, Sort.by(direction, sortProperty, "id")));
        var counts = orderRepository.countByTenantGroupedByStatus(tenantId).stream().collect(
                Collectors.toMap(OrderRepository.StatusCount::getStatus, OrderRepository.StatusCount::getTotal));
        return new OrderListPageResponse(PageResponse.fromPage(result.map(OrderResponse::fromEntity)), counts);
    }

    private static final String ORDER_SEARCH_ACCENTS = "àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ";
    private static final String ORDER_SEARCH_ASCII = foldOrderSearch(ORDER_SEARCH_ACCENTS);

    private static String foldOrderSearch(String value) {
        return Normalizer.normalize(value.toLowerCase(Locale.ROOT), Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "").replace('đ', 'd');
    }

    @Transactional(readOnly = true)
    public List<OrderResponse> getAllOrders(UUID tenantId, OrderStatus status, String requesterRole) {
        if (tenantId == null && !"SYSTEM_ADMIN".equals(requesterRole)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        List<Order> orders;
        if (tenantId != null && status != null) {
            orders = orderRepository.findAllByTenantIdAndStatus(tenantId, status);
        } else if (tenantId != null) {
            orders = orderRepository.findAllByTenantId(tenantId);
        } else if (status != null) {
            orders = orderRepository.findAllByStatus(status);
        } else {
            orders = orderRepository.findAll();
        }
        return orders.stream().map(OrderResponse::fromEntity).toList();
    }

    /**
     * Lấy danh sách đơn hàng đang được giao bởi tài xế.
     */
    @Transactional(readOnly = true)
    public List<OrderResponse> getDriverOrders(UUID driverUserId) {
        List<OrderStatus> activeStatuses = List.of(OrderStatus.PLANNED, OrderStatus.IN_TRANSIT);
        List<Order> orders = orderRepository.findAssignedDriverOrders(driverUserId, activeStatuses);
        log.info("Found {} active orders for driver {}", orders.size(), driverUserId);
        return orders.stream().map(OrderResponse::fromEntity).toList();
    }

    @Transactional
    public OrderResponse cancelOrder(UUID orderId, CancelOrderRequest request, UUID requesterId, String requesterRole) {
        if ("DRIVER".equalsIgnoreCase(requesterRole)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }

        Order order = orderRepository.findForUpdate(orderId)
                .orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        com.swiftroute.orderservice.security.TenantRequestInterceptor.assertRequestTenant(order.getTenant().getId());

        if (order.getDispatchPlan() != null) {
            throw new AppException(ErrorCode.ORDER_IN_DISPATCH_PLAN);
        }

        if (order.getStatus() == OrderStatus.IN_TRANSIT || order.getStatus() == OrderStatus.DELIVERED
                || order.getStatus() == OrderStatus.RETURNING || order.getStatus() == OrderStatus.RETURNED) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }

        if (order.getStatus() == OrderStatus.CANCELLED) {
            throw new AppException(ErrorCode.ORDER_ALREADY_CANCELLED);
        }

        OrderStatus previous = order.getStatus();
        order.setStatus(OrderStatus.CANCELLED);
        String reason = request != null && request.reason() != null && !request.reason().isBlank()
                ? request.reason().trim()
                : "Khách hàng huỷ đơn";
        String cancelNote = "[HUỶ ĐƠN]: " + reason;
        order.setNotes(cancelNote);
        order.setUpdatedAt(Instant.now());

        Order saved = orderRepository.save(order);
        recordStatusChange(saved, previous, OrderStatus.CANCELLED, requesterId, requesterRole, reason);
        log.info("Order cancelled: orderId={}, reason={}", orderId, cancelNote);
        return OrderResponse.fromEntity(saved);
    }

    @Transactional
    public OrderResponse updateOrder(UUID orderId, UpdateOrderRequest request, UUID requesterId, String requesterRole) {
        if ("DRIVER".equalsIgnoreCase(requesterRole)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
        if (request == null) {
            throw new AppException(ErrorCode.VALIDATION_ERROR);
        }

        Order order = orderRepository.findById(orderId)
                .orElseThrow(() -> new AppException(ErrorCode.ORDER_NOT_FOUND));
        com.swiftroute.orderservice.security.TenantRequestInterceptor.assertRequestTenant(order.getTenant().getId());

        if (order.getStatus() != OrderStatus.READY_FOR_DISPATCH && order.getStatus() != OrderStatus.PLANNED) {
            throw new AppException(ErrorCode.INVALID_ORDER_STATUS);
        }

        if (request.customFields() != null && !request.customFields().isEmpty()) {
            order.setCustomFields(customFields.patchValues(order.getTenant().getId(), order.getCustomFields(), request.customFields()));
        }
        if (request.externalOrderCode() != null) {
            order.setExternalOrderCode(
                    request.externalOrderCode().isBlank() ? null : request.externalOrderCode().trim());
        }
        if (request.recipientName() != null) {
            if (request.recipientName().isBlank()) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Tên người nhận không được để trống");
            }
            order.setRecipientName(request.recipientName().trim());
        }
        if (request.recipientPhone() != null) {
            if (request.recipientPhone().isBlank()) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Số điện thoại người nhận không được để trống");
            }
            order.setRecipientPhone(request.recipientPhone().trim());
        }
        if (request.recipientEmail() != null) {
            order.setRecipientEmail(
                    request.recipientEmail().isBlank() ? null : request.recipientEmail().trim());
        }
        if (request.weightKg() != null) {
            if (!Double.isFinite(request.weightKg()) || request.weightKg() <= 0) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Khối lượng phải lớn hơn 0");
            }
            order.setWeightKg(request.weightKg());
        }
        if (request.packageDescription() != null) {
            order.setPackageDescription(
                    request.packageDescription().isBlank() ? null : request.packageDescription().trim());
        }
        if (request.notes() != null) {
            order.setNotes(request.notes().isBlank() ? null : request.notes().trim());
        }
        if (request.priority() != null) {
            order.setPriority(request.priority());
        }
        boolean timeWindowChanged = false;
        if (Boolean.TRUE.equals(request.clearTimeWindow())) {
            if (request.timeWindowStart() != null || request.timeWindowEnd() != null) {
                throw new AppException(ErrorCode.VALIDATION_ERROR);
            }
            timeWindowChanged = order.getTimeWindowStart() != null || order.getTimeWindowEnd() != null;
            order.setTimeWindowStart(null);
            order.setTimeWindowEnd(null);
        } else if (request.timeWindowStart() != null || request.timeWindowEnd() != null) {
            var nextStart = request.timeWindowStart() != null ? request.timeWindowStart() : order.getTimeWindowStart();
            var nextEnd = request.timeWindowEnd() != null ? request.timeWindowEnd() : order.getTimeWindowEnd();
            if (nextStart == null || nextEnd == null || !nextEnd.isAfter(nextStart)) {
                throw new AppException(ErrorCode.VALIDATION_ERROR,
                        "Khung giờ hẹn cần đủ hai mốc và giờ kết thúc phải sau giờ bắt đầu");
            }
            timeWindowChanged = !Objects.equals(order.getTimeWindowStart(), nextStart)
                    || !Objects.equals(order.getTimeWindowEnd(), nextEnd);
            order.setTimeWindowStart(nextStart);
            order.setTimeWindowEnd(nextEnd);
        }

        Integer duration = request.serviceDurationMinutes();
        if (duration != null && duration < 0) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Thời gian dừng phải từ 0 phút");
        }
        boolean durationChanged = duration != null && duration != order.effectiveServiceDurationMinutes();
        if (durationChanged) {
            order.setServiceDurationMinutes(duration);
        }

        order.setUpdatedAt(Instant.now());
        Order saved = orderRepository.save(order);
        if ((durationChanged || timeWindowChanged) && saved.getDispatchPlan() != null) {
            dispatchOrchestration.refreshBeforeDispatch(saved.getDispatchPlan());
        }
        log.info("Order updated: orderId={}, priority={}, actor={}", orderId, saved.getPriority(), requesterId);
        return OrderResponse.fromEntity(saved, customFields.list(saved.getTenant().getId()));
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

    private static String joinReason(String type, String notes) {
        if (notes != null && !notes.isBlank()) {
            return type != null && !type.isBlank() ? type + ": " + notes.trim() : notes.trim();
        }
        return type;
    }
}
