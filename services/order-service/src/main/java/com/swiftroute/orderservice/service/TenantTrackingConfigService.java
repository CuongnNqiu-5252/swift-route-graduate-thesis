package com.swiftroute.orderservice.service;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.orderservice.dto.request.TenantTrackingConfigRequest;
import com.swiftroute.orderservice.dto.response.TenantTrackingConfigResponse;
import com.swiftroute.orderservice.entity.TenantTrackingConfig;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.TenantTrackingConfigRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;
import com.swiftroute.orderservice.service.tracking.TrackingEmailVariable;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class TenantTrackingConfigService {
    private final TenantTrackingConfigRepository tenantTrackingConfigRepository;
    private final TrackingEmailTemplateRenderer renderer;
    @org.springframework.beans.factory.annotation.Autowired
    private TenantCustomFieldService customFields;

    private static final String DEFAULT_SUBJECT = "Theo dõi đơn hàng {ORDER_KEY}";
    private static final String DEFAULT_BODY = """
            <p>Xin chào {CONTACT_NAME},</p>
            <p>Đơn hàng {ORDER_KEY} của bạn đã được điều phối. Theo dõi đơn tại {PUBLIC_TRACKING}.</p>
            <p>Cảm ơn bạn,<br>{BUSINESS_NAME}</p>
            """;

    @Transactional(readOnly = true)
    public TenantTrackingConfigResponse getConfig(UUID tenantId) {
        return findConfig(tenantId).orElseGet(() -> toResponse(TenantTrackingConfig.builder()
                .discloseEta(true).build()));
    }

    @Transactional(readOnly = true)
    public Optional<TenantTrackingConfigResponse> findConfig(UUID tenantId) {
        return tenantTrackingConfigRepository.findById(tenantId).map(this::toResponse);
    }

    @Transactional(readOnly = true)
    public boolean disclosesEta(UUID tenantId) {
        return tenantTrackingConfigRepository.findById(tenantId)
                .map(TenantTrackingConfig::getDiscloseEta).orElse(true);
    }

    @Transactional
    public TenantTrackingConfigResponse updateConfig(
            UUID tenantId,
            TenantTrackingConfigRequest request) {
        TrackingEmailTrigger trigger = request.emailTrigger();
        if (trigger != TrackingEmailTrigger.NONE && trigger != TrackingEmailTrigger.ON_DISPATCH) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Thời điểm gửi email này chưa được hỗ trợ.");
        }
        String sender = renderer.renderSubject(request.emailSenderName(), Map.of());
        String subject = renderer.normalizeSubject(request.emailSubject());
        String body = renderer.normalizeBody(request.emailBody());
        if (body.length() > 32000) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Nội dung email vượt quá độ dài cho phép.");
        }
        if (trigger != TrackingEmailTrigger.NONE && (subject.isBlank() || !renderer.includesTrackingLink(body))) {
            throw new AppException(ErrorCode.VALIDATION_ERROR,
                    "Nhập tiêu đề và chèn biến Liên kết theo dõi trước khi bật gửi email.");
        }

        tenantTrackingConfigRepository.upsert(tenantId, request.discloseEta(), trigger.name(), sender, subject, body);
        return TenantTrackingConfigResponse.builder().discloseEta(request.discloseEta()).emailTrigger(trigger)
                .emailSenderName(sender).emailSubject(subject).emailBody(body).build();
    }

    public EmailPreview preview(TenantTrackingConfigRequest draft) {
        return preview(null, draft);
    }

    public EmailPreview preview(UUID tenantId, TenantTrackingConfigRequest draft) {
        var sample = new java.util.HashMap<>(TrackingEmailVariable.examples());
        if (tenantId != null) sample.putAll(CustomFieldEmailVariables.examples(customFields.list(tenantId)));
        return new EmailPreview(renderer.renderSubject(draft.emailSubject(), sample),
                renderer.renderBody(draft.emailBody(), sample));
    }

    public record EmailPreview(String subject, String body) {}

    private TenantTrackingConfigResponse toResponse(TenantTrackingConfig config) {
        return TenantTrackingConfigResponse.builder()
                .discloseEta(config.getDiscloseEta())
                .emailTrigger(config.getEmailTrigger() == null ? TrackingEmailTrigger.NONE : config.getEmailTrigger())
                .emailSenderName(config.getEmailSenderName() == null ? "SwiftRoute" : config.getEmailSenderName())
                .emailSubject(config.getEmailSubject() == null ? DEFAULT_SUBJECT : config.getEmailSubject())
                .emailBody(renderer.normalizeBody(config.getEmailBody() == null ? DEFAULT_BODY : config.getEmailBody()))
                .build();
    }
}
