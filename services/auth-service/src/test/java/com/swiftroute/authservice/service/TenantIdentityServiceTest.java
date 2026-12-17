package com.swiftroute.authservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import com.swiftroute.authservice.entity.TenantMembership;
import com.swiftroute.authservice.entity.enums.TenantMembershipRole;
import com.swiftroute.authservice.entity.enums.TenantMembershipStatus;
import com.swiftroute.authservice.repository.TenantMembershipRepository;
import com.swiftroute.authservice.repository.UserRepository;

class TenantIdentityServiceTest {
    private final TenantMembershipRepository memberships = mock(TenantMembershipRepository.class);
    private final TenantDetailsClient tenantDetails = mock(TenantDetailsClient.class);
    private final TenantIdentityService service = new TenantIdentityService(mock(UserRepository.class), memberships,
            mock(JwtService.class), mock(JdbcTemplate.class), tenantDetails);

    @Test
    void returnsBusinessNamesForActiveMembershipsAndKeepsMembershipsWithoutNames() {
        UUID user = UUID.randomUUID();
        UUID firstTenant = UUID.randomUUID();
        UUID secondTenant = UUID.randomUUID();
        UUID missingTenant = UUID.randomUUID();
        when(memberships.findByUser_IdAndStatus(user, TenantMembershipStatus.ACTIVE)).thenReturn(
                List.of(membership(firstTenant), membership(secondTenant), membership(missingTenant)));
        when(tenantDetails.businessNames(List.of(firstTenant, secondTenant, missingTenant)))
                .thenReturn(Map.of(firstTenant, "CANTHO01", secondTenant, "Kho Bình Thủy"));

        var result = service.list(user);

        assertThat(result).extracting(item -> item.get("tenant_id"))
                .containsExactly(firstTenant, secondTenant, missingTenant);
        assertThat(result).extracting(item -> item.get("business_name"))
                .containsExactly("CANTHO01", "Kho Bình Thủy", null);
        assertThat(result.getFirst()).containsEntry("role", "VIEWER").containsEntry("status", "ACTIVE");
    }

    @Test
    void skipsNameLookupWhenThereAreNoActiveMemberships() {
        assertThat(service.list(UUID.randomUUID())).isEmpty();
        verifyNoInteractions(tenantDetails);
    }

    private TenantMembership membership(UUID tenantId) {
        return TenantMembership.builder().tenantId(tenantId).membershipRole(TenantMembershipRole.VIEWER)
                .status(TenantMembershipStatus.ACTIVE).build();
    }
}
