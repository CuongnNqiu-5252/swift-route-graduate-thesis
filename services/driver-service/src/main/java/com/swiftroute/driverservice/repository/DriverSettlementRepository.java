package com.swiftroute.driverservice.repository;

import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Page;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import com.swiftroute.driverservice.entity.DriverSettlement;
import jakarta.persistence.LockModeType;

public interface DriverSettlementRepository extends JpaRepository<DriverSettlement, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<DriverSettlement> findByIdAndTenantId(UUID id, UUID tenantId);

    Optional<DriverSettlement> findFirstByIdAndTenantId(UUID id, UUID tenantId);

    List<DriverSettlement> findByStatusOrderByCreatedAtDesc(com.swiftroute.driverservice.entity.enums.SettlementStatus status);

    Page<DriverSettlement> findByTenantId(UUID tenantId, Pageable pageable);

    List<DriverSettlement> findByTenantIdOrderByCreatedAtDesc(UUID tenantId);
}
