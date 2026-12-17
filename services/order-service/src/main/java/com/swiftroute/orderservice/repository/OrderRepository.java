package com.swiftroute.orderservice.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.enums.OrderStatus;

import jakarta.persistence.LockModeType;

public interface OrderRepository extends JpaRepository<Order, UUID>, JpaSpecificationExecutor<Order> {

  @Query(value = "SELECT 'DH-' || nextval('order_code_seq')", nativeQuery = true)
  String nextOrderCode();

  boolean existsByTenantIdAndOrderCode(UUID tenantId, String orderCode);

  List<Order> findAllByTenantIdAndAssignedDriverIdAndIdIn(UUID tenantId, UUID driverId, List<UUID> ids);

  @Query("select o.status as status, count(o) as total from Order o where o.tenant.id = :tenantId group by o.status")
  List<StatusCount> countByTenantGroupedByStatus(UUID tenantId);

  interface StatusCount {
    OrderStatus getStatus();

    long getTotal();
  }

  /**
   * All orders belonging to a tenant.
   * Used by the tenant operations dashboard.
   */
  List<Order> findAllByTenantId(UUID tenantId);

  List<Order> findAllByStatus(OrderStatus status);

  List<Order> findAllByTenantIdAndStatus(UUID tenantId, OrderStatus status);

  List<Order> findAllByTenantIdAndStatusInOrderByUpdatedAtDesc(UUID tenantId, List<OrderStatus> statuses);

  List<Order> findByTenant_IdAndAssignedDriverIdOrderByUpdatedAtDesc(UUID tenantId, UUID driverId);

  /**
   * Find by public tracking token for unauthenticated recipient tracking.
   */
  @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
  @Query("select o from Order o where o.id = :id")
  Optional<Order> findForUpdate(@Param("id") UUID id);

  Optional<Order> findByTrackingToken(String trackingToken);

  /**
   * Find by tenant and external merchant order code (idempotent lookup).
   */
  Optional<Order> findByTenant_IdAndExternalOrderCode(UUID tenantId, String externalOrderCode);

  /**
   * Find orders by recipient phone.
   */
  List<Order> findAllByRecipientPhone(String recipientPhone);

  /**
   * Active orders assigned to a specific driver, ordered by delivery window
   * start.
   * A driver should only see orders in PLANNED or IN_TRANSIT states.
   * Orders are sorted by time_window_start so the driver sees the earliest
   * deadline first (time-window constraint for route optimisation).
   */
  @Query("""
      SELECT o FROM Order o
      WHERE o.assignedDriverId = :driverId
        AND o.status IN :statuses
      ORDER BY o.timeWindowStart ASC
      """)
  List<Order> findAssignedDriverOrders(
      @Param("driverId") UUID driverId,
      @Param("statuses") List<OrderStatus> statuses);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("""
      SELECT o FROM Order o
      WHERE o.id = :orderId
        AND o.tenant.id = :tenantId
      """)
  Optional<Order> findByIdAndTenantIdForUpdate(
      @Param("orderId") UUID orderId,
      @Param("tenantId") UUID tenantId);

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("""
      SELECT o FROM Order o
      WHERE o.tenant.id = :tenantId AND o.id IN :orderIds
      ORDER BY o.id
      """)
  List<Order> findBatchForUpdate(@Param("tenantId") UUID tenantId, @Param("orderIds") List<UUID> orderIds);

  @Modifying
  @Query(value = "DELETE FROM order_import_rows WHERE tenant_id = :tenantId AND order_id = :orderId",
      nativeQuery = true)
  void deleteCompletedImportRow(@Param("tenantId") UUID tenantId, @Param("orderId") UUID orderId);

  @Query(value = """
      SELECT order_id FROM delivery_tasks WHERE order_id IN (:orderIds) AND status <> 'CANCELLED'
      UNION
      SELECT order_id FROM delivery_attempts WHERE order_id IN (:orderIds)
      UNION
      SELECT order_id FROM delivery_incidents WHERE order_id IN (:orderIds)
      """, nativeQuery = true)
  List<UUID> findOrderIdsWithBlockingDeliveryRecords(@Param("orderIds") List<UUID> orderIds);

  @Modifying
  @Query(value = """
      DELETE FROM delivery_tasks
      WHERE tenant_id = :tenantId AND order_id IN (:orderIds) AND status = 'CANCELLED'
      """, nativeQuery = true)
  void deleteCancelledDeliveryTasks(@Param("tenantId") UUID tenantId, @Param("orderIds") List<UUID> orderIds);

  @Modifying
  @Query(value = "DELETE FROM order_import_rows WHERE tenant_id = :tenantId AND order_id IN (:orderIds)",
      nativeQuery = true)
  void deleteCompletedImportRows(@Param("tenantId") UUID tenantId, @Param("orderIds") List<UUID> orderIds);

  /**
   * Calculates total revenue for a tenant from delivered orders.
   */
  @Query("""
      SELECT COALESCE(SUM(o.totalAmount), 0)
      FROM Order o
      WHERE o.tenant.id = :tenantId
        AND o.status = com.swiftroute.orderservice.entity.enums.OrderStatus.DELIVERED
      """)
  java.math.BigDecimal calculateVerifiedRevenueByTenant(@Param("tenantId") UUID tenantId);
}
