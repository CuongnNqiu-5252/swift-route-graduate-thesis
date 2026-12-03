package com.swiftroute.orderservice.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import com.swiftroute.orderservice.entity.TenantCustomField;

public interface TenantCustomFieldRepository extends JpaRepository<TenantCustomField, UUID> {
    List<TenantCustomField> findByTenantIdOrderBySortOrderAscCreatedAtAsc(UUID tenantId);
    Optional<TenantCustomField> findByIdAndTenantId(UUID id, UUID tenantId);
    boolean existsByTenantIdAndFieldKey(UUID tenantId, String fieldKey);
}
