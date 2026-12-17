package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockMultipartFile;

import com.swiftroute.orderservice.dto.request.DeliveryProofConfigRequest;
import com.swiftroute.orderservice.dto.request.DeliveryProofDetails;
import com.swiftroute.orderservice.dto.request.UpdateDeliveryTaskRequest;
import com.swiftroute.orderservice.entity.DeliveryAttempt;
import com.swiftroute.orderservice.entity.DeliveryTask;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.enums.DeliveryTaskStatus;
import com.swiftroute.orderservice.entity.enums.OrderStatus;
import com.swiftroute.orderservice.entity.enums.ProofPolicy;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.AuditLogRepository;
import com.swiftroute.orderservice.repository.DeliveryAttemptRepository;
import com.swiftroute.orderservice.repository.DeliveryIncidentRepository;
import com.swiftroute.orderservice.repository.DeliveryTaskRepository;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.OrderStatusHistoryRepository;
import com.swiftroute.orderservice.repository.OutboxEventRepository;

class DeliveryProofTest {
    private final UUID tenantId = UUID.randomUUID();
    private final UUID driverId = UUID.randomUUID();
    private final Order order = Order.builder().id(UUID.randomUUID())
            .tenant(Tenant.builder().id(tenantId).build()).assignedDriverId(driverId)
            .status(OrderStatus.IN_TRANSIT).build();
    private final DeliveryTask task = DeliveryTask.builder().id(UUID.randomUUID())
            .order(order).tenantId(tenantId).driverId(driverId).build();
    private final MockMultipartFile signature = new MockMultipartFile(
            "signature", "signature.png", "image/png", new byte[]{1, 2, 3});
    private final String photo = "https://example.test/proof.jpg";
    private final DeliveryProofDetails details = new DeliveryProofDetails("Người nhận", 0.0, 106.7);
    private final UpdateDeliveryTaskRequest completion = new UpdateDeliveryTaskRequest(
            DeliveryTaskStatus.COMPLETED, null, "Đã giao", photo, details);
    private final OrderRepository orders = mock(OrderRepository.class);
    private final DeliveryTaskRepository tasks = mock(DeliveryTaskRepository.class);
    private final DeliveryAttemptRepository attempts = mock(DeliveryAttemptRepository.class);
    private final CloudinaryService images = mock(CloudinaryService.class);
    private final TenantSettingsService settings = mock(TenantSettingsService.class);
    private final RecipientDeliveryEvents recipientEvents = mock(RecipientDeliveryEvents.class);
    private final DeliveryProofService proof = new DeliveryProofService(settings, images);
    private final DeliveryExecutionService execution = new DeliveryExecutionService(tasks, attempts, orders,
            mock(AuditLogRepository.class), mock(OutboxEventRepository.class), mock(DispatchPlanRepository.class),
            recipientEvents, proof);

    @BeforeEach
    void setUp() {
        when(tasks.findOrderId(task.getId())).thenReturn(Optional.of(order.getId()));
        when(tasks.findById(task.getId())).thenReturn(Optional.of(task));
        when(orders.findForUpdate(order.getId())).thenReturn(Optional.of(order));
        when(settings.getConfig(tenantId)).thenReturn(new DeliveryProofConfigRequest(
                ProofPolicy.OPTIONAL, ProofPolicy.REQUIRED, ProofPolicy.REQUIRED,
                ProofPolicy.DISABLED, ProofPolicy.DISABLED, ProofPolicy.DISABLED));
    }

    @Test
    void requiredSignatureCannotBeBypassedWithTheLegacyJsonRequest() {
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> execution.update(task.getId(), driverId, "DRIVER", completion, null))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.DELIVERY_PROOF_SIGNATURE_REQUIRED);
        assertThat(order.getStatus()).isEqualTo(OrderStatus.IN_TRANSIT);
        verifyNoInteractions(images, recipientEvents);
        verify(attempts, never()).save(any());
    }

    @Test
    void storageFailurePreservesTheCurrentOrderAndTask() {
        doThrow(new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE))
                .when(images).uploadDeliverySignature(eq(signature), anyString());
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> execution.update(task.getId(), driverId, "DRIVER", completion, signature));
        assertThat(task.getStatus()).isEqualTo(DeliveryTaskStatus.OUT_FOR_DELIVERY);
        assertThat(order.getStatus()).isEqualTo(OrderStatus.IN_TRANSIT);
        verify(images).verifyDeliveryPhoto(photo);
        verify(attempts, never()).save(any());
        verifyNoInteractions(recipientEvents);
    }

    @Test
    void completionPersistsSignatureMetadataOnceOnReplay() {
        when(images.uploadDeliverySignature(eq(signature), anyString())).thenReturn("private/signature-reference");
        execution.update(task.getId(), driverId, "DRIVER", completion, signature);
        execution.update(task.getId(), driverId, "DRIVER", completion, signature);

        var saved = ArgumentCaptor.forClass(DeliveryAttempt.class);
        verify(attempts).save(saved.capture());
        verify(images).uploadDeliverySignature(signature, tenantId + "/" + order.getId() + "/1");
        verify(recipientEvents).recordResult(saved.getValue());
        assertThat(saved.getValue()).extracting(DeliveryAttempt::getSignaturePublicId,
                DeliveryAttempt::getActualRecipientName, DeliveryAttempt::getLat, DeliveryAttempt::getLng,
                DeliveryAttempt::getCompletedBy, DeliveryAttempt::getCompletedAt)
                .containsExactly("private/signature-reference", "Người nhận", 0.0, 106.7, driverId, task.getUpdatedAt());
        assertThat(order.getStatus()).isEqualTo(OrderStatus.DELIVERED);
    }

    @Test
    void failedAttemptUsesItsOwnPolicies() {
        var evidence = proof.store(order, 1, false, "ignored", List.of(photo), details, signature);
        assertThat(evidence.notes()).isNull();
        assertThat(evidence.photos()).isEmpty();
        assertThat(evidence.signatureId()).isNull();
        verifyNoInteractions(images);

        when(settings.getConfig(tenantId)).thenReturn(new DeliveryProofConfigRequest(
                ProofPolicy.DISABLED, ProofPolicy.DISABLED, ProofPolicy.DISABLED,
                ProofPolicy.OPTIONAL, ProofPolicy.REQUIRED, ProofPolicy.OPTIONAL));
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> proof.store(order, 1, false, null, List.of(), null, null))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.DELIVERY_PROOF_SIGNATURE_REQUIRED);
    }

    @Test
    void signatureReadRequiresBothOrderAccessAndAnAttemptOnThatOrder() {
        var timeline = new OrderTimelineService(orders, mock(OrderStatusHistoryRepository.class), attempts,
                mock(DeliveryIncidentRepository.class), images);
        UUID attemptId = UUID.randomUUID();
        when(orders.findById(order.getId())).thenReturn(Optional.of(order));
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> timeline.getDeliverySignature(order.getId(), attemptId, driverId, "OPERATOR",
                        UUID.randomUUID()))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.ORDER_ACCESS_DENIED);
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> timeline.getDeliverySignature(order.getId(), attemptId, driverId, "OPERATOR", null))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.ORDER_ACCESS_DENIED);
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> timeline.getDeliverySignature(order.getId(), attemptId, UUID.randomUUID(), "DRIVER", tenantId))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.ORDER_ACCESS_DENIED);
        assertThatExceptionOfType(AppException.class)
                .isThrownBy(() -> timeline.getDeliverySignature(order.getId(), attemptId, driverId, "DRIVER", tenantId))
                .extracting(AppException::getErrorCode).isEqualTo(ErrorCode.ORDER_NOT_FOUND);
        verifyNoInteractions(images);

        when(attempts.findByIdAndOrder_IdAndTenantId(attemptId, order.getId(), tenantId))
                .thenReturn(Optional.of(DeliveryAttempt.builder().signaturePublicId("private/signature-reference").build()));
        when(images.readDeliverySignature("private/signature-reference")).thenReturn(new byte[]{1, 2, 3});
        assertThat(timeline.getDeliverySignature(order.getId(), attemptId, driverId, "DRIVER", tenantId))
                .containsExactly(1, 2, 3);
    }
}
