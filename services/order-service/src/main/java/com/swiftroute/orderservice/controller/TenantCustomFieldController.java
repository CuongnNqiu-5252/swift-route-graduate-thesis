package com.swiftroute.orderservice.controller;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import com.swiftroute.orderservice.dto.response.ApiResponse;
import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.security.TenantRequestInterceptor;
import com.swiftroute.orderservice.service.TenantCustomFieldService;
import lombok.RequiredArgsConstructor;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/tenants/me/custom-fields")
public class TenantCustomFieldController {
    private static final Set<String> ADMINS = Set.of("OWNER", "TENANT_ADMIN", "SYSTEM_ADMIN");
    private static final Set<String> ORDER_STAFF = Set.of("OWNER", "TENANT_ADMIN", "SYSTEM_ADMIN", "OPERATOR", "STAFF", "MANAGER");
    private final TenantCustomFieldService service;

    @GetMapping
    public ApiResponse<List<TenantCustomField>> list(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role) {
        if (!allowed(role, "tenant:settings:read", ADMINS)
                && !allowed(role, "order:read", ORDER_STAFF)
                && !allowed(role, "order:create", ORDER_STAFF)
                && !allowed(role, "order:update", ORDER_STAFF)) deny();
        return ApiResponse.success(service.list(tenant));
    }

    @GetMapping("/metadata")
    public ApiResponse<List<Map<String, Object>>> metadata(@RequestAttribute("effectiveRole") String role) {
        if (!allowed(role, "tenant:settings:read", ADMINS)) deny();
        return ApiResponse.success(Arrays.stream(CustomFieldType.values()).map(type -> Map.<String, Object>of(
                "type", type, "displays", type.displays, "validation", type.validationKeys, "display", type.displayKeys)).toList());
    }

    @PostMapping
    public ApiResponse<TenantCustomField> create(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @RequestBody TenantCustomFieldService.Definition input) {
        if (!allowed(role, "tenant:settings:manage", ADMINS)) deny();
        return ApiResponse.success(service.save(tenant, null, input));
    }

    @PutMapping("/{id}")
    public ApiResponse<TenantCustomField> update(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @PathVariable UUID id,
            @RequestBody TenantCustomFieldService.Definition input) {
        if (!allowed(role, "tenant:settings:manage", ADMINS)) deny();
        return ApiResponse.success(service.save(tenant, id, input));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> archive(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @PathVariable UUID id, @RequestParam Long version) {
        if (!allowed(role, "tenant:settings:manage", ADMINS)) deny();
        service.archive(tenant, id, version);
        return ApiResponse.success(null);
    }

    @DeleteMapping("/{id}/definition")
    public ApiResponse<Void> deleteDefinition(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @PathVariable UUID id, @RequestParam Long version) {
        if (!allowed(role, "tenant:settings:manage", ADMINS)) deny();
        service.deleteDefinition(tenant, id, version);
        return ApiResponse.success(null);
    }

    @PutMapping("/order")
    public ApiResponse<List<TenantCustomField>> reorder(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @RequestBody List<TenantCustomFieldService.FieldPosition> positions) {
        if (!allowed(role, "tenant:settings:manage", ADMINS)) deny();
        return ApiResponse.success(service.reorder(tenant, positions));
    }

    @PostMapping(value = "/{id}/images", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<Map<String, String>> upload(@RequestAttribute("authorizedTenantId") UUID tenant,
            @RequestAttribute("effectiveRole") String role, @PathVariable UUID id, @RequestParam("file") MultipartFile file) {
        if (!allowed(role, "order:create", ORDER_STAFF) && !allowed(role, "order:update", ORDER_STAFF)) deny();
        return ApiResponse.success(Map.of("url", service.upload(tenant, id, file).getUrl()));
    }

    private static boolean allowed(String role, String permission, Set<String> fallback) {
        return TenantRequestInterceptor.isAuthorizedForPermission(role, permission, fallback);
    }

    private static void deny() {
        throw new AppException(ErrorCode.ACCESS_DENIED);
    }
}
