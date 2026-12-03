package com.swiftroute.orderservice.entity.enums;

/**
 * Reason a planning cycle was triggered.
 */
public enum PlanTriggerType {
    /** Legacy plan created when the queue reached the batch threshold. */
    BATCH_SIZE,
    /** Legacy plan created when the oldest order reached the queue wait threshold. */
    MAX_WAIT,
    /** A published Operation Flow schedule was due. */
    SCHEDULED,
    /** Legacy plan created for an urgent order. */
    URGENT,
    /** Operator pressed the manual "Trigger planning now" button in Web Admin. */
    MANUAL
}

