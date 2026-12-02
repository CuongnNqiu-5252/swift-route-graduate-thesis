package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.exception.CustomFieldException;
import com.swiftroute.orderservice.repository.CustomFieldImageRepository;
import com.swiftroute.orderservice.repository.TenantCustomFieldRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;

class TenantCustomFieldTest {
    private final UUID tenant = UUID.randomUUID();
    private final TenantCustomFieldRepository repository = mock(TenantCustomFieldRepository.class);
    private final TenantCustomFieldService service = new TenantCustomFieldService(repository,
            mock(CustomFieldImageRepository.class), mock(CloudinaryService.class), mock(JdbcTemplate.class));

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
