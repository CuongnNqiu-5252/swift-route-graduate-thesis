package com.swiftroute.orderservice.service;

import java.util.List;
import java.util.Objects;

import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import com.swiftroute.orderservice.dto.request.DeliveryProofDetails;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.enums.ProofPolicy;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
class DeliveryProofService {
    private final TenantSettingsService settings;
    private final CloudinaryService images;

    Evidence store(Order order, int attemptNumber, boolean delivered, String notes,
            List<String> photoUrls, DeliveryProofDetails details, MultipartFile signature) {
        var tenantId = order.getTenant().getId();
        var config = settings.getConfig(tenantId);
        var notePolicy = delivered ? config.successNotePolicy() : config.failedNotePolicy();
        var photoPolicy = delivered ? config.successPhotoPolicy() : config.failedPhotoPolicy();
        var signaturePolicy = delivered ? config.successSignaturePolicy() : config.failedSignaturePolicy();

        String savedNotes = notePolicy == ProofPolicy.DISABLED ? null : nonBlank(notes);
        List<String> photos = photoPolicy == ProofPolicy.DISABLED || photoUrls == null ? List.of()
                : photoUrls.stream().map(DeliveryProofService::nonBlank).filter(Objects::nonNull).toList();
        MultipartFile png = signaturePolicy == ProofPolicy.DISABLED ? null : signature;
        require(notePolicy != ProofPolicy.REQUIRED || savedNotes != null, ErrorCode.DELIVERY_PROOF_NOTE_REQUIRED);
        require(photoPolicy != ProofPolicy.REQUIRED || !photos.isEmpty(), ErrorCode.DELIVERY_PROOF_PHOTO_REQUIRED);
        require(signaturePolicy != ProofPolicy.REQUIRED || png != null, ErrorCode.DELIVERY_PROOF_SIGNATURE_REQUIRED);

        String recipient = details == null ? null : nonBlank(details.actualRecipientName());
        Double latitude = details == null ? null : details.latitude();
        Double longitude = details == null ? null : details.longitude();
        boolean signed = png != null;
        boolean needsIdentityAndLocation = signed || (delivered && details != null);
        require(recipient == null ? !needsIdentityAndLocation : recipient.codePointCount(0, recipient.length()) <= 100,
                ErrorCode.DELIVERY_PROOF_RECIPIENT_INVALID);
        if (needsIdentityAndLocation || latitude != null || longitude != null) {
            require(inRange(latitude, 90) && inRange(longitude, 180), ErrorCode.DELIVERY_PROOF_LOCATION_INVALID);
        }

        photos.forEach(images::verifyDeliveryPhoto);
        String signatureId = signed
                ? images.uploadDeliverySignature(png, tenantId + "/" + order.getId() + "/" + attemptNumber)
                : null;
        return new Evidence(savedNotes, photos, signatureId, recipient, latitude, longitude);
    }

    private static boolean inRange(Double value, double limit) {
        return value != null && Double.isFinite(value) && Math.abs(value) <= limit;
    }

    private static String nonBlank(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static void require(boolean condition, ErrorCode error) {
        if (!condition) {
            throw new AppException(error);
        }
    }

    record Evidence(String notes, List<String> photos, String signatureId, String recipient, Double lat, Double lng) {
        String firstPhoto() {
            return photos.isEmpty() ? null : photos.getFirst();
        }
    }
}
