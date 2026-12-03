package com.swiftroute.orderservice.service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer.ImageField;

final class CustomFieldEmailVariables {
    private CustomFieldEmailVariables() {}

    static Map<String, String> forOrder(Map<String, Object> values, List<TenantCustomField> fields) {
        var result = new LinkedHashMap<String, String>();
        for (var field : fields) {
            var id = field.getId();
            result.put(token(id), display(field, values.get(id.toString())));
        }
        return result;
    }

    static Map<String, String> examples(List<TenantCustomField> fields) {
        var result = new LinkedHashMap<String, String>();
        for (var field : fields) {
            var value = CustomFieldRules.from(field.getConfig()).defaultValue();
            result.put(token(field.getId()), value == null ? "[" + field.getLabel() + "]" : display(field, value));
        }
        return result;
    }

    static Map<String, ImageField> imagesForOrder(Map<String, Object> values, List<TenantCustomField> fields) {
        var result = new LinkedHashMap<String, ImageField>();
        for (var field : fields) {
            if (field.getFieldType() != CustomFieldType.IMAGE) continue;
            if (values.get(field.getId().toString()) instanceof List<?> urls) {
                result.put(token(field.getId()), new ImageField(field.getLabel(),
                        urls.stream().filter(String.class::isInstance).map(String.class::cast).toList()));
            }
        }
        return result;
    }

    private static String token(UUID id) {
        return "CUSTOM_FIELD_" + id.toString().replace("-", "").toUpperCase(Locale.ROOT);
    }

    private static String display(TenantCustomField field, Object value) {
        if (value == null) return "";
        var rules = CustomFieldRules.from(field.getConfig());
        if (value instanceof Boolean flag) {
            var label = rules.display().get(flag ? "trueLabel" : "falseLabel");
            return Objects.toString(label, flag ? "Có" : "Không");
        }
        if (value instanceof Number) {
            var unit = rules.display().get("unit");
            return unit == null ? value.toString() : value + " " + unit;
        }
        if (value instanceof List<?> list) {
            return String.join(", ", list.stream().map(item -> display(field, item)).toList());
        }
        return rules.options().stream().filter(option -> value.equals(option.get("value")))
                .map(option -> option.get("label").toString()).findFirst().orElse(value.toString());
    }
}
