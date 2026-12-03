package com.swiftroute.orderservice.controller;

import java.util.Set;
import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.swiftroute.orderservice.dto.request.TenantTrackingConfigRequest;
import com.swiftroute.orderservice.dto.response.ApiResponse;
import com.swiftroute.orderservice.dto.response.TenantTrackingConfigResponse;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;
import com.swiftroute.orderservice.security.TenantRequestInterceptor;
import com.swiftroute.orderservice.service.TenantTrackingConfigService;

import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;

@RestController
@RequiredArgsConstructor
@RequestMapping({"/api/tenants/tenant-tracking-config", "/api/tenants/me/tracking-config"})
public class TenantTrackingConfigController {
    private final TenantTrackingConfigService tenantTrackingConfigService;
    private static final Set<String> ADMIN_ROLES = Set.of("OWNER", "TENANT_ADMIN", "SYSTEM_ADMIN");

    @GetMapping
    public ResponseEntity<ApiResponse<TenantTrackingConfigResponse>> getConfig(
            @RequestAttribute("authorizedTenantId") UUID tenantId,
            @RequestAttribute("effectiveRole") String role) {
        requirePermission(role, "tenant:settings:read");
        return ResponseEntity.ok(
                ApiResponse.success(tenantTrackingConfigService.getConfig(tenantId)));
    }

    @PutMapping
    public ResponseEntity<ApiResponse<TenantTrackingConfigResponse>> updateConfig(
            @RequestAttribute("authorizedTenantId") UUID tenantId,
            @RequestAttribute("effectiveRole") String role,
            @Valid @RequestBody TenantTrackingConfigRequest request) {
        requirePermission(role, "tenant:settings:manage");
        return ResponseEntity.ok(
                ApiResponse.success(
                        tenantTrackingConfigService.updateConfig(tenantId, request)));
    }

    @PostMapping("/preview")
    public ApiResponse<TenantTrackingConfigService.EmailPreview> preview(
            @RequestAttribute("authorizedTenantId") UUID tenantId,
            @RequestAttribute("effectiveRole") String role,
            @Valid @RequestBody TenantTrackingConfigRequest request) {
        requirePermission(role, "tenant:settings:read");
        return ApiResponse.success(tenantTrackingConfigService.preview(tenantId, request));
    }

    private static void requirePermission(String role, String permission) {
        if (!TenantRequestInterceptor.isAuthorizedForPermission(role, permission, ADMIN_ROLES)) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
    }
}
