package com.swiftroute.authservice.service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.swiftroute.authservice.entity.TenantMembership;
import com.swiftroute.authservice.entity.User;
import com.swiftroute.authservice.entity.enums.Role;
import com.swiftroute.authservice.entity.enums.TenantMembershipRole;
import com.swiftroute.authservice.entity.enums.TenantMembershipStatus;
import com.swiftroute.authservice.exception.AppException;
import com.swiftroute.authservice.exception.ErrorCode;
import com.swiftroute.authservice.repository.TenantMembershipRepository;
import com.swiftroute.authservice.repository.UserRepository;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class TenantIdentityService {
    private final UserRepository users;
    private final TenantMembershipRepository memberships;
    private final JwtService jwt;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final TenantDetailsClient tenantDetails;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private TenantPermissionService tenantPermissionService;

    @Transactional(readOnly = true)
    public Map<String, Object> context(UUID userId, UUID tenantId) {
        User user = users.findById(userId).orElseThrow(() -> new AppException(ErrorCode.USER_NOT_FOUND));
        if (!"ACTIVE".equals(user.getStatus()))
            throw new AppException(ErrorCode.ACCESS_DENIED);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("user_id", userId);
        result.put("email", user.getEmail());
        result.put("email_verified", user.isEmailVerified());
        result.put("system_role", user.getRole().name());
        if (tenantId != null) {
            TenantMembership m = memberships.findByTenantIdAndUser_Id(tenantId, userId).orElse(null);
            boolean admin = Role.SYSTEM_ADMIN == user.getRole();
            if (!admin && (m == null || m.getStatus() != TenantMembershipStatus.ACTIVE))
                throw new AppException(ErrorCode.ACCESS_DENIED);
            String membershipRole = m != null ? m.getMembershipRole().name() : "SYSTEM_ADMIN";
            List<String> permissions = resolvePermissions(user.getRole(), m, membershipRole);
            Long permVer = (m != null && m.getPermissionsVersion() != null) ? m.getPermissionsVersion() : 1L;
            result.put("membership_role", membershipRole);
            result.put("tenant_id", tenantId);
            result.put("permissions", permissions);
            result.put("permissions_version", permVer);
        }
        return result;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> list(UUID userId) {
        var activeMemberships = memberships.findByUser_IdAndStatus(userId, TenantMembershipStatus.ACTIVE);
        if (activeMemberships.isEmpty()) return List.of();
        var businessNames = tenantDetails.businessNames(activeMemberships.stream().map(TenantMembership::getTenantId).toList());
        return activeMemberships.stream()
                .map(m -> {
                    List<String> perms = resolvePermissions(Role.USER, m, m.getMembershipRole().name());
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("tenant_id", m.getTenantId());
                    item.put("business_name", businessNames.get(m.getTenantId()));
                    item.put("role", m.getMembershipRole().name());
                    item.put("status", m.getStatus().name());
                    item.put("permissions", perms);
                    item.put("permissions_version", m.getPermissionsVersion() != null ? m.getPermissionsVersion() : 1L);
                    return item;
                })
                .toList();
    }

    @Transactional
    public Map<String, Object> switchTenant(UUID userId, UUID tenantId) {
        context(userId, tenantId);
        User user = users.findById(userId).orElseThrow();
        TenantMembership m = memberships.findByTenantIdAndUser_Id(tenantId, userId).orElse(null);
        String role = m != null ? m.getMembershipRole().name() : null;
        List<String> permissions = resolvePermissions(user.getRole(), m, role);
        Long permVer = (m != null && m.getPermissionsVersion() != null) ? m.getPermissionsVersion() : 1L;
        String token = (tenantPermissionService != null)
                ? jwt.generateTenantAccessToken(user, tenantId, role, permissions, permVer, 15)
                : jwt.generateTenantAccessToken(user, tenantId, role, 15);
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("access_token", token);
        response.put("tenant_id", tenantId);
        response.put("role", role != null ? role : user.getRole().name());
        response.put("permissions", permissions);
        response.put("permissions_version", permVer);
        return response;
    }

    private List<String> resolvePermissions(Role systemRole, TenantMembership membership, String fallbackRoleName) {
        if (tenantPermissionService != null) {
            return tenantPermissionService.resolveEffectivePermissions(systemRole, membership);
        }
        return com.swiftroute.authservice.entity.enums.TenantPermission
                .defaultPermissionsForRoleName(fallbackRoleName, systemRole);
    }

    @Transactional
    public void provision(UUID tenantId, UUID userId) {
        jdbc.execute("SELECT pg_advisory_xact_lock(" + (long) tenantId.hashCode() + ")");
        User user = users.findById(userId).orElseThrow(() -> new AppException(ErrorCode.USER_NOT_FOUND));
        if (!user.isEmailVerified())
            throw new AppException(ErrorCode.EMAIL_NOT_VERIFIED);
        jdbc.update(
                "INSERT INTO tenant_memberships (membership_id, tenant_id, user_id, membership_role, status, last_event_version, created_at, updated_at) VALUES (?, ?, ?, 'OWNER', 'ACTIVE', 0, now(), now()) ON CONFLICT (tenant_id, user_id) DO NOTHING",
                UUID.randomUUID(), tenantId, userId);
        TenantMembership m = memberships.findByTenantIdAndUser_Id(tenantId, userId).orElseThrow();
        if (m.getMembershipRole() != TenantMembershipRole.OWNER || m.getStatus() != TenantMembershipStatus.ACTIVE)
            throw new AppException(ErrorCode.ACCESS_DENIED);
    }
}
