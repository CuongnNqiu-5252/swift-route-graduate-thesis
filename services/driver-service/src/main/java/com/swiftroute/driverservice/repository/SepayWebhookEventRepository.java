package com.swiftroute.driverservice.repository;

import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;

import com.swiftroute.driverservice.entity.SepayWebhookEvent;

public interface SepayWebhookEventRepository extends JpaRepository<SepayWebhookEvent, UUID> {
    boolean existsBySepayTransactionId(Long sepayTransactionId);
}
