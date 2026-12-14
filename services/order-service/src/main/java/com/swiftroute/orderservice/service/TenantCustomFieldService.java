package com.swiftroute.orderservice.service;

import static com.swiftroute.orderservice.service.CustomFieldRules.require;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import com.swiftroute.orderservice.entity.CustomFieldImage;
import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.repository.CustomFieldImageRepository;
import com.swiftroute.orderservice.repository.TenantCustomFieldRepository;
import com.swiftroute.orderservice.repository.TenantTrackingConfigRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class TenantCustomFieldService {
    private final TenantCustomFieldRepository fields;
    private final CustomFieldImageRepository images;
    private final CloudinaryService storage;
    private final JdbcTemplate jdbc;
    private final TenantTrackingConfigRepository trackingConfigs;

    public record Definition(String fieldKey, String label, String description, CustomFieldType fieldType,
            String displayType, boolean required, boolean active, Map<String, Object> config, Long version) {}

    public record FieldPosition(UUID id, Long version) {}

    public List<TenantCustomField> list(UUID tenantId) {
        return fields.findByTenantIdOrderBySortOrderAscCreatedAtAsc(tenantId);
    }

    @Transactional
    public TenantCustomField save(UUID tenantId, UUID fieldId, Definition input) {
        lockTenant(tenantId);
        var list = list(tenantId);
        var field = fieldId == null ? new TenantCustomField() : owned(tenantId, fieldId);
        String key = input.fieldKey() == null ? "" : input.fieldKey().trim();
        String label = input.label() == null ? "" : input.label().trim();
        require(key.matches("[a-z][a-z0-9_]{0,63}"), "Mã trường chỉ gồm chữ thường, chữ số và dấu gạch dưới.");
        require(!label.isBlank() && label.length() <= 120, "Tên trường cần từ 1 đến 120 ký tự.");
        require(input.description() == null || input.description().length() <= 1000, "Mô tả tối đa 1000 ký tự.");
        require(input.fieldType() != null && input.displayType() != null, "Chọn kiểu dữ liệu và kiểu hiển thị.");
        var config = input.config() == null ? Map.<String, Object>of() : input.config();
        var rules = CustomFieldRules.from(config);
        rules.validateDefinition(input.fieldType(), input.displayType());
        if (fieldId == null) {
            require(list.size() < 100, "Doanh nghiệp có thể cấu hình tối đa 100 trường.");
            require(!fields.existsByTenantIdAndFieldKey(tenantId, key), "Mã trường đã tồn tại.");
            field.setTenantId(tenantId);
            field.setSortOrder(list.stream().mapToInt(TenantCustomField::getSortOrder).max().orElse(-1) + 1);
        } else {
            checkVersion(field, input.version());
            require(key.equals(field.getFieldKey()), "Mã trường được giữ từ lúc tạo.");
            if (field.getFieldType() != input.fieldType()) {
                require(!inUse(tenantId, fieldId), "Trường đã có dữ liệu nên không thể đổi kiểu.");
            } else if (input.fieldType() == CustomFieldType.SELECT || input.fieldType() == CustomFieldType.MULTI_SELECT) {
                config = retainOldOptions(field, config, rules);
            }
        }
        field.setFieldKey(key);
        field.setLabel(label);
        field.setDescription(input.description());
        field.setFieldType(input.fieldType());
        field.setDisplayType(input.displayType());
        field.setRequired(input.required());
        field.setActive(input.active());
        field.setConfig(config);
        field.setUpdatedAt(Instant.now());
        if (rules.defaultValue() != null) rules.validateValue(field, rules.defaultValue());
        return fields.saveAndFlush(field);
    }

    @Transactional
    public List<TenantCustomField> reorder(UUID tenantId, List<FieldPosition> positions) {
        lockTenant(tenantId);
        var current = byId(list(tenantId));
        require(positions.size() == current.size(), "Danh sách trường đã thay đổi. Vui lòng tải lại.");
        for (int index = 0; index < positions.size(); index++) {
            var item = positions.get(index);
            var field = item.id() == null ? null : current.remove(item.id().toString());
            require(field != null, "Danh sách trường đã thay đổi. Vui lòng tải lại.");
            checkVersion(field, item.version());
            field.setSortOrder(index);
            field.setUpdatedAt(Instant.now());
        }
        fields.flush();
        return list(tenantId);
    }

    public Map<String, Object> createValues(UUID tenantId, Map<String, Object> supplied) {
        lockTenant(tenantId);
        var current = byId(list(tenantId));
        var incoming = supplied == null ? Map.<String, Object>of() : supplied;
        require(incoming.keySet().stream().allMatch(key -> current.containsKey(key) && current.get(key).isActive()),
                "Vận đơn có trường chưa được kích hoạt hoặc không thuộc doanh nghiệp.");
        var values = new LinkedHashMap<String, Object>();
        for (var field : current.values()) {
            if (!field.isActive()) continue;
            String key = field.getId().toString();
            var rules = CustomFieldRules.from(field.getConfig());
            Object value = rules.validateValue(field, incoming.containsKey(key) ? incoming.get(key) : rules.defaultValue());
            if (value != null) values.put(key, value);
        }
        verifyImages(tenantId, current, values);
        return values;
    }

    public Map<String, Object> patchValues(UUID tenantId, Map<String, Object> existing, Map<String, Object> changes) {
        if (changes == null || changes.isEmpty()) return existing;
        lockTenant(tenantId);
        var current = byId(list(tenantId));
        var values = new LinkedHashMap<>(existing);
        var updated = new LinkedHashMap<String, Object>();
        for (var entry : changes.entrySet()) {
            var field = current.get(entry.getKey());
            require(field != null, "Trường không thuộc doanh nghiệp.");
            if (sameValue(existing.get(entry.getKey()), entry.getValue())) continue;
            require(field.isActive(), "Trường đã ngừng sử dụng: " + field.getLabel() + ".");
            Object value = CustomFieldRules.from(field.getConfig())
                    .validateValue(field, entry.getValue(), existing.get(entry.getKey()));
            if (value == null) values.remove(entry.getKey());
            else {
                values.put(entry.getKey(), value);
                updated.put(entry.getKey(), value);
            }
        }
        verifyImages(tenantId, current, updated);
        return values;
    }

    @Transactional
    public CustomFieldImage upload(UUID tenantId, UUID fieldId, MultipartFile file) {
        var field = owned(tenantId, fieldId);
        require(field.isActive() && field.getFieldType() == CustomFieldType.IMAGE, "Trường hình ảnh đã ngừng sử dụng.");
        var rules = CustomFieldRules.from(field.getConfig());
        String type = Objects.toString(file.getContentType(), "");
        require(type.startsWith("image/") && rules.acceptsImage(type.substring(6), file.getSize()),
                "Định dạng hoặc dung lượng ảnh vượt giới hạn của trường.");
        var uploaded = storage.uploadImage(file, "custom-fields/" + tenantId + "/" + fieldId);
        require(rules.acceptsImage(uploaded.format(), uploaded.bytes()), "Ảnh tải lên không phù hợp với cấu hình.");
        return images.save(new CustomFieldImage(uploaded.url(), tenantId, fieldId, uploaded.publicId(),
                uploaded.format(), uploaded.bytes(), uploaded.uploadedAt(), false));
    }

    private void verifyImages(UUID tenantId, Map<String, TenantCustomField> definitions, Map<String, Object> values) {
        var urls = values.entrySet().stream().filter(entry -> definitions.get(entry.getKey()).getFieldType() == CustomFieldType.IMAGE)
                .flatMap(entry -> ((List<?>) entry.getValue()).stream().map(String.class::cast)).distinct().toList();
        if (urls.isEmpty()) return;
        var known = images.findByTenantIdAndUrlIn(tenantId, urls).stream()
                .collect(Collectors.toMap(CustomFieldImage::getUrl, Function.identity()));
        for (var entry : values.entrySet()) {
            var field = definitions.get(entry.getKey());
            if (field.getFieldType() != CustomFieldType.IMAGE) continue;
            var rules = CustomFieldRules.from(field.getConfig());
            for (Object url : (List<?>) entry.getValue()) {
                var image = known.get(url);
                require(image != null && field.getId().equals(image.getFieldId())
                        && rules.acceptsImage(image.getFormat(), image.getBytes()), "Ảnh không hợp lệ cho trường " + field.getLabel() + ".");
                image.setAttached(true);
            }
        }
    }

    @Transactional
    public void discardUnusedUpload(UUID tenantId, String url, Instant cutoff) {
        lockTenant(tenantId);
        images.findById(url).filter(image -> tenantId.equals(image.getTenantId())
                && !image.isAttached() && image.getUploadedAt().isBefore(cutoff)).ifPresent(image -> {
            storage.deleteCustomFieldImage(image.getPublicId());
            images.delete(image);
        });
    }

    @Transactional
    public void archive(UUID tenantId, UUID fieldId, Long version) {
        lockTenant(tenantId);
        var field = owned(tenantId, fieldId);
        checkVersion(field, version);
        field.setActive(false);
        field.setUpdatedAt(Instant.now());
    }

    @Transactional
    public void deleteDefinition(UUID tenantId, UUID fieldId, Long version) {
        lockTenant(tenantId);
        var field = owned(tenantId, fieldId);
        checkVersion(field, version);
        require(!inUse(tenantId, fieldId),
                "Trường đã có dữ liệu trên vận đơn. Bạn có thể tắt trường để ngừng sử dụng.");
        require(!images.existsByTenantIdAndFieldId(tenantId, fieldId),
                "Trường còn ảnh đã tải lên. Bạn có thể tắt trường để ngừng sử dụng.");
        String token = CustomFieldEmailVariables.token(fieldId);
        trackingConfigs.findById(tenantId).ifPresent(config ->
                require(!Objects.toString(config.getEmailSubject(), "").contains(token)
                        && !Objects.toString(config.getEmailBody(), "").contains(token),
                        "Hãy gỡ trường này khỏi mẫu email theo dõi trước khi xóa."));
        fields.delete(field);
    }

    private void lockTenant(UUID tenantId) {
        jdbc.queryForList("select tenant_id from tenants where tenant_id = ? for no key update", tenantId);
    }

    private boolean inUse(UUID tenantId, UUID fieldId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from orders where tenant_id = ? and jsonb_exists(custom_fields, ?))",
                Boolean.class, tenantId, fieldId.toString()));
    }

    private TenantCustomField owned(UUID tenantId, UUID fieldId) {
        return fields.findByIdAndTenantId(fieldId, tenantId).orElseThrow(() -> new AppException(ErrorCode.ACCESS_DENIED));
    }

    private static void checkVersion(TenantCustomField field, Long version) {
        if (!Objects.equals(field.getVersion(), version)) throw new AppException(ErrorCode.CONCURRENT_UPDATE);
    }

    private static Map<String, TenantCustomField> byId(List<TenantCustomField> list) {
        return list.stream().collect(Collectors.toMap(field -> field.getId().toString(), Function.identity(),
                (first, second) -> first, LinkedHashMap::new));
    }

    private static boolean sameValue(Object oldValue, Object newValue) {
        if (oldValue instanceof Number && newValue instanceof Number) {
            return new BigDecimal(oldValue.toString()).compareTo(new BigDecimal(newValue.toString())) == 0;
        }
        return Objects.equals(oldValue, newValue);
    }

    private static Map<String, Object> retainOldOptions(TenantCustomField field, Map<String, Object> config, CustomFieldRules rules) {
        var options = new ArrayList<>(rules.options());
        var keys = options.stream().map(option -> option.get("value")).collect(Collectors.toSet());
        for (var old : CustomFieldRules.from(field.getConfig()).options()) {
            if (!keys.contains(old.get("value"))) {
                options.add(Map.of("value", old.get("value"), "label", old.get("label"), "active", false));
            }
        }
        require(options.size() <= 200, "Một trường hỗ trợ tối đa 200 lựa chọn kể cả lựa chọn lịch sử.");
        var updated = new LinkedHashMap<>(config);
        var validation = new LinkedHashMap<Object, Object>(rules.validation());
        validation.put("options", options);
        updated.put("validation", validation);
        return updated;
    }
}
