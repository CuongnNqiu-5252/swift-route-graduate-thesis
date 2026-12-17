package com.swiftroute.orderservice.entity;

import java.time.Instant;
import java.util.UUID;
import jakarta.persistence.*;
import lombok.*;

@Entity
@Table(name = "custom_field_images")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
public class CustomFieldImage {
    @Id
    @Column(length = 500)
    private String url;
    private UUID tenantId;
    private UUID fieldId;
    private String publicId;
    private String format;
    private long bytes;
    private Instant uploadedAt;
    private boolean attached;
}
