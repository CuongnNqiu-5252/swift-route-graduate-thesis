package com.swiftroute.driverservice.controller;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.swiftroute.driverservice.repository.DriverRepository;

class InternalFleetControllerTest {

    private final DriverRepository drivers = mock(DriverRepository.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        var controller = new InternalFleetController(drivers, null, null);
        ReflectionTestUtils.setField(controller, "key", "test-internal-key");
        mvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void returnsOnlyNamesFoundForTheRequestedTenantAndUsers() throws Exception {
        UUID tenantId = UUID.randomUUID();
        UUID linkedUserId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();
        var profile = mock(DriverRepository.DriverName.class);
        when(profile.getUserId()).thenReturn(linkedUserId);
        when(profile.getFullName()).thenReturn("Current driver name");
        when(drivers.findByTenantIdAndUserIdIn(tenantId, List.of(linkedUserId, otherUserId)))
                .thenReturn(List.of(profile));

        mvc.perform(post("/internal/fleet/{tenantId}/profiles/names", tenantId)
                        .header("X-Service-Key", "test-internal-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[\"%s\",\"%s\"]".formatted(linkedUserId, otherUserId)))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"%s\":\"Current driver name\"}".formatted(linkedUserId)));
    }

    @Test
    void rejectsAnInvalidServiceKeyBeforeLookingUpNames() throws Exception {
        mvc.perform(post("/internal/fleet/{tenantId}/profiles/names", UUID.randomUUID())
                        .header("X-Service-Key", "invalid-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[\"%s\"]".formatted(UUID.randomUUID())))
                .andExpect(status().isForbidden());

        verifyNoInteractions(drivers);
    }
}
