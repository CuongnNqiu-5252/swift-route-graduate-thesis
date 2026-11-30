package com.swiftroute.orderservice.repository;

import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import com.swiftroute.orderservice.entity.TenantTrackingConfig;

@Repository
public interface TenantTrackingConfigRepository extends JpaRepository<TenantTrackingConfig, UUID> {
    @Modifying
    @Query(value = """
            INSERT INTO tenant_tracking_configs
                (tenant_id, disclose_eta, email_trigger, email_sender_name, email_subject, email_body)
            VALUES (:tenantId, :discloseEta, :trigger, :sender, :subject, :body)
            ON CONFLICT (tenant_id) DO UPDATE SET
                disclose_eta = EXCLUDED.disclose_eta,
                email_trigger = EXCLUDED.email_trigger,
                email_sender_name = EXCLUDED.email_sender_name,
                email_subject = EXCLUDED.email_subject,
                email_body = EXCLUDED.email_body,
                updated_at = now()
            """, nativeQuery = true)
    void upsert(@Param("tenantId") UUID tenantId, @Param("discloseEta") boolean discloseEta,
            @Param("trigger") String trigger, @Param("sender") String sender,
            @Param("subject") String subject, @Param("body") String body);

}
