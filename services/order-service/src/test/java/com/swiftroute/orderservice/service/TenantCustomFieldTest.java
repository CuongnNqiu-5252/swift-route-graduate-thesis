package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.entity.TenantTrackingConfig;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.CustomFieldException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.CustomFieldImageRepository;
import com.swiftroute.orderservice.repository.TenantCustomFieldRepository;
import com.swiftroute.orderservice.repository.TenantTrackingConfigRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;

class TenantCustomFieldTest {
    private final UUID tenant = UUID.randomUUID();
    private final TenantCustomFieldRepository repository = mock(TenantCustomFieldRepository.class);
    private final CustomFieldImageRepository images = mock(CustomFieldImageRepository.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final TenantTrackingConfigRepository tracking = mock(TenantTrackingConfigRepository.class);
    private final TenantCustomFieldService service = new TenantCustomFieldService(repository,
            images, mock(CloudinaryService.class), jdbc, tracking);

    @Test
    void deletesUnusedFieldsEvenWhenAlreadyDisabled() {
        var field = savedField();
        field.setActive(false);
        service.deleteDefinition(tenant, field.getId(), 2L);
        verify(repository).delete(field);
    }

    @Test
    void rejectsStaleAndCrossTenantDeletes() {
        var field = savedField();
        assertThatThrownBy(() -> service.deleteDefinition(tenant, field.getId(), 1L))
                .isInstanceOfSatisfying(AppException.class, ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.CONCURRENT_UPDATE));
        assertThatThrownBy(() -> service.deleteDefinition(UUID.randomUUID(), field.getId(), 2L))
                .isInstanceOfSatisfying(AppException.class, ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.ACCESS_DENIED));
        verify(repository, never()).delete(any());
    }

    @Test
    void preservesOrderDataAndUploadedImages() {
        var field = savedField();
        when(jdbc.queryForObject(contains("jsonb_exists"), eq(Boolean.class), eq(tenant), eq(key(field))))
                .thenReturn(true, false);
        assertThatThrownBy(() -> service.deleteDefinition(tenant, field.getId(), 2L))
                .isInstanceOf(CustomFieldException.class).hasMessageContaining("vận đơn");
        when(images.existsByTenantIdAndFieldId(tenant, field.getId())).thenReturn(true);
        assertThatThrownBy(() -> service.deleteDefinition(tenant, field.getId(), 2L))
                .isInstanceOf(CustomFieldException.class).hasMessageContaining("ảnh");
        assertThat(field.isActive()).isTrue();
        verify(repository, never()).delete(any());
    }

    @Test
    void protectsTrackingEmailSubjectAndBodyUntilReferenceIsRemoved() {
        var field = savedField();
        String token = CustomFieldEmailVariables.token(field.getId());
        var config = TenantTrackingConfig.builder().emailSubject("{" + token + "}").build();
        when(tracking.findById(tenant)).thenReturn(Optional.of(config));
        assertThatThrownBy(() -> service.deleteDefinition(tenant, field.getId(), 2L))
                .isInstanceOf(CustomFieldException.class).hasMessageContaining("email");
        config.setEmailSubject("Đơn hàng");
        config.setEmailBody("<span data-variable=\"" + token + "\"></span>");
        assertThatThrownBy(() -> service.deleteDefinition(tenant, field.getId(), 2L))
                .isInstanceOf(CustomFieldException.class).hasMessageContaining("email");
        verify(repository, never()).delete(any());
        config.setEmailBody("");
        service.deleteDefinition(tenant, field.getId(), 2L);
        verify(repository).delete(field);
    }

    private TenantCustomField savedField() {
        var field = field(CustomFieldType.TEXT, false, Map.of());
        field.setVersion(2L);
        when(repository.findByIdAndTenantId(field.getId(), tenant)).thenReturn(Optional.of(field));
        return field;
    }

    @Test
    void createsWithDefaultsAndChecksAllRequiredFields() {
        var amount = field(CustomFieldType.NUMBER, true, Map.of("defaultValue", 0));
        var recipientNote = field(CustomFieldType.TEXT, true, Map.of());
        when(repository.findByTenantIdOrderBySortOrderAscCreatedAtAsc(tenant)).thenReturn(List.of(amount, recipientNote));
        assertThatThrownBy(() -> service.createValues(tenant, Map.of())).isInstanceOf(CustomFieldException.class);
        assertThat(service.createValues(tenant, Map.of(key(recipientNote), "Gọi trước")))
                .containsEntry(key(amount), 0).containsEntry(key(recipientNote), "Gọi trước");
        assertThat(service.patchValues(tenant, Map.of(), Map.of())).isEmpty();
    }

    @Test
    void rejectsUnknownFieldsAndUnregisteredImages() {
        var image = field(CustomFieldType.IMAGE, false, Map.of());
        when(repository.findByTenantIdOrderBySortOrderAscCreatedAtAsc(tenant)).thenReturn(List.of(image));
        assertThatThrownBy(() -> service.createValues(tenant, Map.of(UUID.randomUUID().toString(), true)))
                .isInstanceOf(CustomFieldException.class);
        assertThatThrownBy(() -> service.createValues(tenant, Map.of(key(image), List.of("https://example.test/photo.png"))))
                .isInstanceOf(CustomFieldException.class);
    }

    @Test
    void keepsPreviouslySelectedInactiveOptionsButRejectsNewUse() {
        var flag = field(CustomFieldType.MULTI_SELECT, false, Map.of("validation", Map.of("options", List.of(
                Map.of("value", "OLD", "label", "Cũ", "active", false),
                Map.of("value", "NEW", "label", "Mới")))));
        when(repository.findByTenantIdOrderBySortOrderAscCreatedAtAsc(tenant)).thenReturn(List.of(flag));
        Map<String, Object> change = Map.of(key(flag), List.of("OLD", "NEW"));
        assertThatThrownBy(() -> service.createValues(tenant, change)).isInstanceOf(CustomFieldException.class);
        assertThat(service.patchValues(tenant, Map.of(key(flag), List.of("OLD")), change)).isEqualTo(change);
    }

    @Test
    void formatsOnlyScopedVariablesAndEscapesTheirHtml() {
        var note = field(CustomFieldType.TEXT, false, Map.of());
        var variables = CustomFieldEmailVariables.forOrder(Map.of(key(note), "<img onerror=alert(1)>"), List.of(note));
        String token = variables.keySet().iterator().next();
        var renderer = new TrackingEmailTemplateRenderer();
        String template = "<p>{" + token + "} {CUSTOM_FIELD_00000000000000000000000000000000}</p>";
        assertThat(renderer.renderBody(template, variables))
                .contains("&lt;img onerror=alert(1)&gt;").doesNotContain("<img", "000000");
        assertThat(renderer.renderSubject("{" + token + "}", variables)).isEqualTo("<img onerror=alert(1)>");
    }

    private TenantCustomField field(CustomFieldType type, boolean required, Map<String, Object> config) {
        var field = new TenantCustomField();
        field.setId(UUID.randomUUID());
        field.setTenantId(tenant);
        field.setFieldType(type);
        field.setActive(true);
        field.setRequired(required);
        field.setLabel("Kiểm thử");
        field.setConfig(config);
        return field;
    }

    private String key(TenantCustomField field) {
        return field.getId().toString();
    }
}
