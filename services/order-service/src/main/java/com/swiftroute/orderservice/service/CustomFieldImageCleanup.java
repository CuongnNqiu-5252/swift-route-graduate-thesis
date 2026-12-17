package com.swiftroute.orderservice.service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import com.swiftroute.orderservice.repository.CustomFieldImageRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Component
@RequiredArgsConstructor
@Slf4j
class CustomFieldImageCleanup {
    private final CustomFieldImageRepository images;
    private final TenantCustomFieldService fields;

    @Scheduled(cron = "${custom-fields.image-cleanup-cron:0 15 3 * * *}")
    void purgeAbandonedUploads() {
        var cutoff = Instant.now().minus(30, ChronoUnit.DAYS);
        for (var image : images.findTop50ByAttachedFalseAndUploadedAtBeforeOrderByUploadedAtAsc(cutoff)) {
            try {
                fields.discardUnusedUpload(image.getTenantId(), image.getUrl(), cutoff);
            } catch (RuntimeException unavailable) {
                log.warn("Could not discard an unused custom field image for tenant {}", image.getTenantId());
            }
        }
    }
}
