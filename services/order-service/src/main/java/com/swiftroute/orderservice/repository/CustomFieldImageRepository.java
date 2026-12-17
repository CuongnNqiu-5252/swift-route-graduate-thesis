package com.swiftroute.orderservice.repository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import com.swiftroute.orderservice.entity.CustomFieldImage;

public interface CustomFieldImageRepository extends JpaRepository<CustomFieldImage, String> {
    boolean existsByTenantIdAndFieldId(UUID tenantId, UUID fieldId);

    List<CustomFieldImage> findTop50ByAttachedFalseAndUploadedAtBeforeOrderByUploadedAtAsc(java.time.Instant cutoff);

    List<CustomFieldImage> findByTenantIdAndUrlIn(UUID tenantId, Collection<String> urls);
}
