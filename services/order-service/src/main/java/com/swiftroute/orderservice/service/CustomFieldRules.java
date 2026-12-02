package com.swiftroute.orderservice.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.exception.CustomFieldException;

record CustomFieldRules(Map<?, ?> validation, Map<?, ?> display, Object defaultValue) {
    static final Set<String> FORMATS = Set.of("JPEG", "PNG", "WEBP");
    static final int MAX_IMAGES = 20;

    static CustomFieldRules from(Map<String, Object> config) {
        if (config == null) config = Map.of();
        require(Set.of("validation", "display", "defaultValue").containsAll(config.keySet()),
                "Cấu hình trường có thuộc tính không được hỗ trợ.");
        return new CustomFieldRules(group(config.get("validation")), group(config.get("display")), config.get("defaultValue"));
    }

    void validateDefinition(CustomFieldType type, String displayType) {
        require(type.displays.contains(displayType), "Kiểu hiển thị không tương thích.");
        require(type.validationKeys.containsAll(validation.keySet()) && type.displayKeys.containsAll(display.keySet()),
                "Thuộc tính cấu hình không phù hợp với kiểu trường.");
        require(!display.containsKey("rows") || "TEXTAREA".equals(displayType),
                "Chỉ trường văn bản nhiều dòng hỗ trợ số dòng.");
        for (var entry : display.entrySet()) {
            if ("rows".equals(entry.getKey())) {
                integer(entry.getValue(), 2, 20, "Số dòng không hợp lệ.");
            } else {
                require(entry.getValue() instanceof String text && text.length() <= 200, "Nhãn hiển thị không hợp lệ.");
            }
        }
        switch (type) {
            case TEXT -> bounds("minLength", "maxLength", 0, 10000);
            case NUMBER -> {
                for (String key : List.of("min", "max", "step")) {
                    if (validation.containsKey(key)) decimal(validation.get(key), "Giới hạn số không hợp lệ.");
                }
                requireInOrder(number("min"), number("max"));
                require(number("step") == null || number("step").signum() > 0, "Bước phải lớn hơn 0.");
                if (validation.containsKey("precision")) integer(validation.get("precision"), 0, 12, "Độ chính xác không hợp lệ.");
                require(!"SLIDER".equals(displayType) || (number("min") != null && number("max") != null
                        && number("min").compareTo(number("max")) < 0), "Thanh trượt cần giới hạn nhỏ nhất và lớn nhất.");
            }
            case SELECT, MULTI_SELECT -> {
                var options = options();
                var ids = new HashSet<>();
                require(!options.isEmpty() && options.size() <= 200, "Cần từ 1 đến 200 lựa chọn.");
                for (var option : options) {
                    require(Set.of("value", "label", "active").containsAll(option.keySet())
                            && option.get("value") instanceof String value && !value.isBlank()
                            && value.length() <= 120 && ids.add(value)
                            && option.get("label") instanceof String label && !label.isBlank()
                            && label.length() <= 120
                            && (!option.containsKey("active") || option.get("active") instanceof Boolean),
                            "Lựa chọn phải có mã duy nhất và tên hiển thị.");
                }
                if (type == CustomFieldType.MULTI_SELECT) bounds("minSelections", "maxSelections", 0, options.size());
            }
            case DATE, TIME, DATETIME -> {
                String suffix = dateSuffix(type);
                requireInOrder(dateBound(type, "min" + suffix), dateBound(type, "max" + suffix));
            }
            case IMAGE -> {
                bounds("minImages", "maxImages", 0, MAX_IMAGES);
                require(limit("maxImages", 5) >= Math.max(1, limit("minImages", 0)), "Giới hạn số ảnh không hợp lệ.");
                if (validation.containsKey("maxFileSizeMb")) integer(validation.get("maxFileSizeMb"), 1, 10, "Ảnh tối đa 10 MB.");
                require(!formats().isEmpty() && FORMATS.containsAll(formats()), "Định dạng ảnh phải là JPEG, PNG hoặc WEBP.");
                require(defaultValue == null, "Trường hình ảnh không có giá trị mặc định.");
            }
            case BOOLEAN -> {}
        }
    }

    Object validateValue(TenantCustomField field, Object value) {
        return validateValue(field, value, null);
    }

    Object validateValue(TenantCustomField field, Object value, Object previous) {
        String error = "Giá trị không hợp lệ cho trường " + field.getLabel() + ".";
        if (value == null || (value instanceof String str && str.isBlank())
                || (value instanceof List<?> list && list.isEmpty())) {
            require(!field.isRequired(), "Vui lòng nhập " + field.getLabel() + ".");
            return null;
        }
        switch (field.getFieldType()) {
            case TEXT -> {
                require(value instanceof String, error);
                int length = ((String) value).length();
                require(length >= limit("minLength", 0) && length <= limit("maxLength", 10000), error);
            }
            case NUMBER -> {
                BigDecimal number = decimal(value, error);
                requireInRange(number, number("min"), number("max"), error);
                require(!validation.containsKey("precision")
                        || number.stripTrailingZeros().scale() <= limit("precision", 12), error);
                BigDecimal step = number("step");
                if (step != null) {
                    BigDecimal base = number("min") == null ? BigDecimal.ZERO : number("min");
                    require(number.subtract(base).remainder(step).signum() == 0, error);
                }
            }
            case BOOLEAN -> require(value instanceof Boolean, error);
            case SELECT -> require(isActiveOption(value), error);
            case MULTI_SELECT -> {
                List<?> list = uniqueList(value, error);
                require(list.size() >= limit("minSelections", 0) && list.size() <= limit("maxSelections", 200)
                        && list.stream().allMatch(item -> isActiveOption(item)
                                || (previous instanceof List<?> old && old.contains(item))), error);
            }
            case DATE, TIME, DATETIME -> {
                var type = field.getFieldType();
                String suffix = dateSuffix(type);
                requireInRange(parseDate(type, value, error), dateBound(type, "min" + suffix),
                        dateBound(type, "max" + suffix), error);
            }
            case IMAGE -> {
                List<?> list = uniqueList(value, error);
                require(list.size() >= limit("minImages", 0) && list.size() <= limit("maxImages", 5)
                        && list.stream().allMatch(item -> item instanceof String text && text.length() <= 500), error);
            }
        }
        return value;
    }

    boolean acceptsImage(String format, long size) {
        String normalized = format.toUpperCase(Locale.ROOT);
        if ("JPG".equals(normalized)) normalized = "JPEG";
        return formats().contains(normalized) && size > 0 && size <= limit("maxFileSizeMb", 10) * 1024L * 1024;
    }

    boolean isActiveOption(Object value) {
        return options().stream().anyMatch(option -> value.equals(option.get("value")) && !Boolean.FALSE.equals(option.get("active")));
    }

    List<Map<?, ?>> options() {
        var raw = validation.get("options");
        if (raw == null) return List.of();
        require(raw instanceof List<?> && ((List<?>) raw).stream().allMatch(Map.class::isInstance), "Lựa chọn không hợp lệ.");
        return ((List<?>) raw).stream().<Map<?, ?>>map(item -> (Map<?, ?>) item).toList();
    }

    private List<?> formats() {
        Object raw = validation.containsKey("allowedFormats") ? validation.get("allowedFormats") : List.copyOf(FORMATS);
        return uniqueList(raw, "Định dạng ảnh không hợp lệ.");
    }

    private void bounds(String minKey, String maxKey, int min, int max) {
        if (validation.containsKey(minKey)) integer(validation.get(minKey), min, max, "Giới hạn nhỏ nhất không hợp lệ.");
        if (validation.containsKey(maxKey)) integer(validation.get(maxKey), min, max, "Giới hạn lớn nhất không hợp lệ.");
        require(limit(minKey, min) <= limit(maxKey, max), "Giới hạn nhỏ nhất vượt quá giới hạn lớn nhất.");
    }

    private int limit(String key, int fallback) {
        return validation.get(key) instanceof Number value ? value.intValue() : fallback;
    }

    private BigDecimal number(String key) {
        Object value = validation.get(key);
        return value == null ? null : decimal(value, "Giới hạn số không hợp lệ.");
    }

    private String dateBound(CustomFieldType type, String key) {
        return validation.containsKey(key) ? parseDate(type, validation.get(key), "Mốc thời gian không hợp lệ.") : null;
    }

    private static String dateSuffix(CustomFieldType type) {
        return switch (type) {
            case DATE -> "Date";
            case TIME -> "Time";
            default -> "DateTime";
        };
    }

    private static String parseDate(CustomFieldType type, Object value, String error) {
        require(value instanceof String, error);
        String text = (String) value;
        try {
            return switch (type) {
                case DATE -> LocalDate.parse(text).toString();
                case TIME -> LocalTime.parse(text).toString();
                default -> {
                    try {
                        yield LocalDateTime.parse(text).toString();
                    } catch (DateTimeParseException ignored) {
                        yield OffsetDateTime.parse(text).atZoneSameInstant(java.time.ZoneId.of("Asia/Ho_Chi_Minh"))
                                .toLocalDateTime().toString();
                    }
                }
            };
        } catch (DateTimeParseException invalid) {
            throw new CustomFieldException(error);
        }
    }

    private static Map<?, ?> group(Object value) {
        if (value == null) return Map.of();
        require(value instanceof Map<?, ?>, "Nhóm cấu hình phải là đối tượng.");
        return (Map<?, ?>) value;
    }

    private static List<?> uniqueList(Object value, String error) {
        require(value instanceof List<?>, error);
        List<?> list = (List<?>) value;
        require(list.stream().noneMatch(java.util.Objects::isNull) && new HashSet<>(list).size() == list.size(), error);
        return list;
    }

    private static BigDecimal decimal(Object value, String error) {
        require(value instanceof Number, error);
        try {
            BigDecimal result = new BigDecimal(value.toString());
            require(Math.abs((long) result.scale()) <= 64 && result.precision() <= 64, error);
            return result;
        } catch (NumberFormatException invalid) {
            throw new CustomFieldException(error);
        }
    }

    private static void integer(Object value, int min, int max, String error) {
        BigDecimal number = decimal(value, error);
        require(number.stripTrailingZeros().scale() <= 0, error);
        requireInRange(number, BigDecimal.valueOf(min), BigDecimal.valueOf(max), error);
    }

    private static <T extends Comparable<T>> void requireInOrder(T min, T max) {
        require(min == null || max == null || min.compareTo(max) <= 0, "Giới hạn nhỏ nhất vượt quá giới hạn lớn nhất.");
    }

    private static <T extends Comparable<T>> void requireInRange(T value, T min, T max, String error) {
        require((min == null || min.compareTo(value) <= 0) && (max == null || max.compareTo(value) >= 0), error);
    }

    static void require(boolean condition, String message) {
        if (!condition) throw new CustomFieldException(message);
    }
}
