package com.swiftroute.orderservice.entity;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "tenant_custom_fields")
@Getter
@Setter
@NoArgsConstructor
public class TenantCustomField {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "field_id")
    private UUID id;
    private UUID tenantId;
    private String fieldKey;
    private String label;
    private String description;
    @Enumerated(EnumType.STRING)
    private CustomFieldType fieldType;
    private String displayType;
    @Column(name = "is_required")
    private boolean required;
    @Column(name = "is_active")
    private boolean active;
    private int sortOrder;
    @JdbcTypeCode(SqlTypes.JSON)
    private Map<String, Object> config;
    @Version
    private Long version;
    private Instant createdAt = Instant.now();
    private Instant updatedAt = Instant.now();
}
