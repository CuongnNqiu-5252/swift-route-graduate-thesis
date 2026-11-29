package com.swiftroute.orderservice.service.planning;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.entity.enums.PlanTriggerType;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Starts due Operation Flow schedules and handles explicit planning requests
 * from Dispatch.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class PlanningTriggerScheduler {

    private final DispatchOrchestrationService orchestrationService;
    private final AdvisoryLockHelper advisoryLockHelper;
    private final PlanningFlowScheduleService planningSchedule;

    @Scheduled(cron = "0 * * * * *")
    public void triggerScheduledFlows() {
        for (UUID tenantId : planningSchedule.dueTenants(Instant.now())) {
            try {
                planningSchedule.runDue(tenantId, Instant.now());
            } catch (PlanningFlowScheduleService.RunFailure failure) {
                log.error("Scheduled planning flow failed for tenant {}", tenantId, failure);
                try {
                    planningSchedule.recordFailure(failure);
                } catch (Exception recordError) {
                    log.error("Could not record scheduled planning failure for tenant {}", tenantId, recordError);
                }
            } catch (Exception e) {
                log.error("Scheduled planning flow failed for tenant {}: {}", tenantId, e.getMessage(), e);
            }
        }
    }

    /**
     * Manual trigger — called by {@code POST /api/orders/dispatch/trigger} from Web
     * Admin.
     * Runs immediately and observes the same tenant lock as scheduled planning.
     *
     * @param tenantId         UUID of the tenant to trigger planning for
     * @param pickupLocationId optional depot to restrict planning to
     * @param orderIds         selected orders, or null to consider all eligible
     *                         orders
     */
    @Transactional
    public DispatchOrchestrationService.CycleResult triggerManual(
            UUID tenantId, UUID pickupLocationId, Set<UUID> orderIds) {
        log.info("Manual planning trigger for tenant {}.", tenantId);
        boolean acquired = advisoryLockHelper.tryLock(tenantId.getMostSignificantBits());
        if (!acquired) {
            log.warn("Manual trigger for tenant {} skipped — concurrent planning already in progress.", tenantId);
            return new DispatchOrchestrationService.CycleResult("IN_PROGRESS", 0, List.of());
        }
        return orchestrationService.executeFlowCycle(tenantId, PlanTriggerType.MANUAL, pickupLocationId, orderIds);
    }

}
