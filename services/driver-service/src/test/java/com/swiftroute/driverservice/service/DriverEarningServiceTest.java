package com.swiftroute.driverservice.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.swiftroute.driverservice.dto.event.DeliveryCompletedEvent;
import com.swiftroute.driverservice.dto.request.CreateSettlementRequest;
import com.swiftroute.driverservice.dto.request.UpdateEarningPolicyRequest;
import com.swiftroute.driverservice.entity.Driver;
import com.swiftroute.driverservice.entity.DriverEarning;
import com.swiftroute.driverservice.entity.DriverSettlement;
import com.swiftroute.driverservice.entity.EarningPolicy;
import com.swiftroute.driverservice.entity.enums.EarningStatus;
import com.swiftroute.driverservice.entity.enums.SettlementStatus;
import com.swiftroute.driverservice.exception.AppException;
import com.swiftroute.driverservice.exception.ErrorCode;
import com.swiftroute.driverservice.repository.DriverEarningRepository;
import com.swiftroute.driverservice.repository.DriverRepository;
import com.swiftroute.driverservice.repository.DriverSettlementRepository;
import com.swiftroute.driverservice.repository.EarningPolicyRepository;
import com.swiftroute.driverservice.repository.OutboxEventRepository;

@ExtendWith(MockitoExtension.class)
class DriverEarningServiceTest {

    @Mock private DriverEarningRepository earnings;
    @Mock private EarningPolicyRepository policies;
    @Mock private DriverSettlementRepository settlements;
    @Mock private DriverRepository drivers;
    @Mock private OutboxEventRepository outboxEvents;
    @Mock private GoongRoadDistanceService roadDistanceService;

    private DriverEarningService service;
    private final UUID tenantId = UUID.randomUUID();
    private final UUID driverUserId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        service = new DriverEarningService(earnings, policies, settlements, drivers, outboxEvents, roadDistanceService);
    }

    private EarningPolicy policy() {
        return EarningPolicy.builder()
                .tenantId(tenantId)
                .baseAmount(new BigDecimal("12000"))
                .perKmAmount(new BigDecimal("3000"))
                .minimumAmount(new BigDecimal("15000"))
                .heavyWeightThresholdKg(new BigDecimal("5.00"))
                .heavyBonusAmount(new BigDecimal("2000"))
                .build();
    }

    private DriverEarning recordWithGoong(Optional<BigDecimal> goongDistance) {
        Driver driver = Driver.builder().id(UUID.randomUUID()).userId(driverUserId).tenantId(tenantId)
                .fullName("Tai xe A").build();
        when(earnings.findByOrderId(any())).thenReturn(Optional.empty());
        when(drivers.findByUserId(driverUserId)).thenReturn(Optional.of(driver));
        when(policies.findById(tenantId)).thenReturn(Optional.of(policy()));
        when(earnings.save(any(DriverEarning.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(roadDistanceService.getBikeRoadDistanceKm(any(), any(), any(), any())).thenReturn(goongDistance);

        DeliveryCompletedEvent event = new DeliveryCompletedEvent(UUID.randomUUID(), UUID.randomUUID(),
                UUID.randomUUID(), tenantId, driverUserId, 10.0, 106.0, 10.03, 106.0, 2.0,
                Instant.parse("2026-11-12T03:00:00Z"));
        return service.recordCompletedDelivery(event);
    }

    @Test
    void usesGoongBikeRoadDistanceWhenAvailable() {
        // Goong Direction API returns exact motorcycle road distance: 4.18 km
        DriverEarning earning = recordWithGoong(Optional.of(new BigDecimal("4.18")));

        assertEquals(new BigDecimal("4.18"), earning.getPayableDistanceKm());
        // 4.18 * 3000 = 12540
        assertEquals(new BigDecimal("12540"), earning.getDistanceAmount());
        // 12000 + 12540 = 24540 -> rounded to 25000 VND
        assertEquals(new BigDecimal("25000"), earning.getNetAmount());
    }

    @Test
    void fallsBackToGeodesicDistanceWhenGoongUnavailable() {
        // When Goong is unconfigured or unavailable, fallback to straight-line distance (3.34 km)
        DriverEarning earning = recordWithGoong(Optional.empty());

        assertEquals(new BigDecimal("3.34"), earning.getPayableDistanceKm());
        // 3.34 * 3000 = 10020
        assertEquals(new BigDecimal("10020"), earning.getDistanceAmount());
        // 12000 + 10020 = 22020 -> rounded to 22000 VND
        assertEquals(new BigDecimal("22000"), earning.getNetAmount());
    }

    @Test
    void updatePolicySavesBasicParametersCleanly() {
        EarningPolicy existing = policy();
        when(policies.findById(tenantId)).thenReturn(Optional.of(existing));
        when(policies.save(any(EarningPolicy.class))).thenAnswer(invocation -> invocation.getArgument(0));

        var response = service.updatePolicy(tenantId, new UpdateEarningPolicyRequest(new BigDecimal("14000"),
                new BigDecimal("3500"), new BigDecimal("18000"), new BigDecimal("10.00"), new BigDecimal("5000")));

        assertEquals(new BigDecimal("14000"), response.baseAmount());
        assertEquals(new BigDecimal("3500"), response.perKmAmount());
        assertEquals(new BigDecimal("18000"), response.minimumAmount());
        assertEquals(new BigDecimal("10.00"), response.heavyWeightThresholdKg());
        assertEquals(new BigDecimal("5000"), response.heavyBonusAmount());
    }

    @Test
    void confirmSettlementClosesTheEarningsWithoutRecordingAPayment() {
        UUID driverId = UUID.randomUUID();
        UUID settlementId = UUID.randomUUID();
        UUID actorId = UUID.randomUUID();
        Instant from = Instant.parse("2026-11-01T00:00:00Z");
        Instant to = Instant.parse("2026-12-01T00:00:00Z");
        Driver driver = Driver.builder().id(driverId).tenantId(tenantId).userId(driverUserId)
                .fullName("Tai xe A").build();
        DriverEarning earning = DriverEarning.builder().netAmount(new BigDecimal("25000")).build();
        AtomicReference<DriverSettlement> savedSettlement = new AtomicReference<>();

        when(drivers.findLockedById(driverId)).thenReturn(Optional.of(driver));
        when(drivers.findById(driverId)).thenReturn(Optional.of(driver));
        when(earnings.findByTenantIdAndDriverIdAndStatusAndSettlementIdIsNullAndCompletedAtGreaterThanEqualAndCompletedAtLessThan(
                tenantId, driverId, EarningStatus.PENDING, from, to)).thenReturn(List.of(earning));
        when(settlements.save(any(DriverSettlement.class))).thenAnswer(invocation -> {
            DriverSettlement settlement = invocation.getArgument(0);
            settlement.setId(settlementId);
            savedSettlement.set(settlement);
            return settlement;
        });
        when(settlements.findByIdAndTenantId(settlementId, tenantId))
                .thenAnswer(invocation -> Optional.ofNullable(savedSettlement.get()));
        when(earnings.findBySettlementIdOrderByCompletedAtAsc(settlementId)).thenReturn(List.of(earning));

        var response = service.confirmSettlement(tenantId, new CreateSettlementRequest(driverId, from, to), actorId);

        assertEquals(settlementId, response.id());
        assertEquals(new BigDecimal("25000"), response.totalAmount());
        assertEquals(actorId, response.approvedBy());
        assertEquals(SettlementStatus.APPROVED, response.status());
        assertNull(response.paidAt());
        assertEquals(settlementId, earning.getSettlementId());
        assertEquals(EarningStatus.APPROVED, earning.getStatus());
        assertEquals(response, service.approveSettlement(tenantId, settlementId, UUID.randomUUID()));
        verify(outboxEvents).save(argThat(event -> "settlement.approved".equals(event.getEventType())
                && settlementId.equals(event.getAggregateId())));
    }

    @Test
    void payoutRetryPreservesFirstReceiptAndDoesNotSendAnotherEvent() {
        UUID driverId = UUID.randomUUID();
        UUID settlementId = UUID.randomUUID();
        UUID firstActorId = UUID.randomUUID();
        UUID otherActorId = UUID.randomUUID();
        Driver driver = Driver.builder().id(driverId).tenantId(tenantId).userId(driverUserId)
                .fullName("Tai xe A").build();
        DriverSettlement settlement = DriverSettlement.builder().id(settlementId).tenantId(tenantId)
                .driverId(driverId).status(SettlementStatus.APPROVED).earningCount(1)
                .totalAmount(new BigDecimal("25000")).build();
        DriverEarning earning = DriverEarning.builder().status(EarningStatus.APPROVED).build();

        when(settlements.findByIdAndTenantId(settlementId, tenantId)).thenReturn(Optional.of(settlement));
        when(earnings.findBySettlementIdOrderByCompletedAtAsc(settlementId)).thenReturn(List.of(earning));
        when(settlements.save(settlement)).thenReturn(settlement);
        when(drivers.findById(driverId)).thenReturn(Optional.of(driver));

        var recorded = service.markPaid(tenantId, settlementId, firstActorId, "TX-12345");
        var retried = service.markPaid(tenantId, settlementId, otherActorId, " TX-12345 ");
        var conflict = assertThrows(AppException.class,
                () -> service.markPaid(tenantId, settlementId, otherActorId, "TX-99999"));

        assertEquals(recorded, retried);
        assertEquals(firstActorId, retried.paidBy());
        assertEquals(0, recorded.paidAt().getNano() % 1000);
        assertEquals("TX-12345", settlement.getPaymentReference());
        assertEquals(EarningStatus.PAID, earning.getStatus());
        assertEquals(ErrorCode.INVALID_SETTLEMENT_STATUS, conflict.getErrorCode());
        verify(settlements).save(settlement);
        verify(outboxEvents).save(argThat(event -> "settlement.paid".equals(event.getEventType())
                && settlementId.equals(event.getAggregateId())));
    }

    @Test
    void settlementsIncludeDriverBankAccountMetadataForVietQr() {
        UUID driverId = UUID.randomUUID();
        UUID settlementId = UUID.randomUUID();
        Driver driver = Driver.builder()
                .id(driverId)
                .userId(driverUserId)
                .tenantId(tenantId)
                .fullName("Nguyen Van Tai")
                .bankCode("MB")
                .bankAccountNumber("0901234567")
                .bankAccountName("NGUYEN VAN TAI")
                .build();
        DriverSettlement settlement = DriverSettlement.builder()
                .id(settlementId)
                .tenantId(tenantId)
                .driverId(driverId)
                .periodStart(Instant.parse("2026-11-01T00:00:00Z"))
                .periodEnd(Instant.parse("2026-12-01T00:00:00Z"))
                .status(SettlementStatus.APPROVED)
                .earningCount(5)
                .totalAmount(new BigDecimal("125000"))
                .build();
        when(settlements.findByTenantIdOrderByCreatedAtDesc(tenantId)).thenReturn(List.of(settlement));
        when(drivers.findById(driverId)).thenReturn(Optional.of(driver));

        var responses = service.settlements(tenantId);

        assertEquals(1, responses.size());
        assertEquals("MB", responses.get(0).driverBankCode());
        assertEquals("0901234567", responses.get(0).driverBankAccountNumber());
        assertEquals("NGUYEN VAN TAI", responses.get(0).driverBankAccountName());
    }
}
