package com.swiftroute.authservice.controller;

import java.io.IOException;
import java.util.UUID;

import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RestController;

import com.swiftroute.authservice.service.TenantEmployeeService;
import com.swiftroute.authservice.service.UserAvatarService;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;

@RestController
@RequiredArgsConstructor
public class UserAvatarController {

    private final UserAvatarService avatars;
    private final TenantEmployeeService tenantEmployees;

    @GetMapping("/api/auth/me/avatar")
    public ResponseEntity<byte[]> getOwnAvatar(Authentication authentication) {
        return avatars.find(UUID.fromString(authentication.getName()))
                .map(UserAvatarController::image).orElseGet(() -> ResponseEntity.noContent().build());
    }

    @PutMapping(value = "/api/auth/me/avatar", consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public ResponseEntity<byte[]> replaceOwnAvatar(Authentication authentication, HttpServletRequest request)
            throws IOException {
        return image(avatars.replace(UUID.fromString(authentication.getName()), request.getInputStream()));
    }

    @GetMapping("/api/tenants/{tenantId}/members/{membershipId}/avatar")
    public ResponseEntity<byte[]> getMemberAvatar(@PathVariable UUID tenantId, @PathVariable UUID membershipId,
            Authentication authentication) {
        UUID userId = tenantEmployees.resolveMemberAvatarUser(tenantId, membershipId,
                UUID.fromString(authentication.getName()));
        return avatars.find(userId).map(UserAvatarController::image)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @Operation(summary = "Lấy ảnh đại diện của một tài khoản (bao gồm tài xế) trong doanh nghiệp")
    @GetMapping("/api/tenants/{tenantId}/members/users/{userId}/avatar")
    public ResponseEntity<byte[]> getTenantUserAvatar(@PathVariable UUID tenantId, @PathVariable UUID userId,
            Authentication authentication) {
        return tenantEmployees.resolveTenantUserAvatar(tenantId, userId, UUID.fromString(authentication.getName()))
                .flatMap(avatars::find)
                .map(UserAvatarController::image)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    private static ResponseEntity<byte[]> image(byte[] data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG).body(data);
    }
}
