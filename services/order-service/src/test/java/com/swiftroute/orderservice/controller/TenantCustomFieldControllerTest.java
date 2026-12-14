package com.swiftroute.orderservice.controller;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.swiftroute.orderservice.exception.GlobalExceptionHandler;
import com.swiftroute.orderservice.service.TenantCustomFieldService;

class TenantCustomFieldControllerTest {
    @Test
    void permanentDeletionRequiresManagePermissionAndIsSeparateFromArchiving() throws Exception {
        var service = mock(TenantCustomFieldService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new TenantCustomFieldController(service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        var tenant = UUID.randomUUID();
        var id = UUID.randomUUID();
        String path = "/api/tenants/me/custom-fields/{id}";
        mvc.perform(delete(path + "/definition", id).param("version", "3")
                        .requestAttr("authorizedTenantId", tenant).requestAttr("effectiveRole", "STAFF")
                        .requestAttr("authorizedPermissions", Set.of("tenant:settings:read")))
                .andExpect(status().isForbidden());
        verifyNoInteractions(service);

        mvc.perform(delete(path + "/definition", id).param("version", "3")
                        .requestAttr("authorizedTenantId", tenant).requestAttr("effectiveRole", "STAFF")
                        .requestAttr("authorizedPermissions", Set.of("tenant:settings:manage")))
                .andExpect(status().isOk());
        verify(service).deleteDefinition(tenant, id, 3L);

        mvc.perform(delete(path, id).param("version", "3")
                        .requestAttr("authorizedTenantId", tenant).requestAttr("effectiveRole", "OWNER"))
                .andExpect(status().isOk());
        verify(service).archive(tenant, id, 3L);
    }
}
