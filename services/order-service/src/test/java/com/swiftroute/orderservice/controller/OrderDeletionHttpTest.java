package com.swiftroute.orderservice.controller;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.swiftroute.orderservice.exception.GlobalExceptionHandler;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.security.JwtTokenValidator;
import com.swiftroute.orderservice.security.TenantRequestInterceptor;
import com.swiftroute.orderservice.service.OrderService;

import io.jsonwebtoken.Claims;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

class OrderDeletionHttpTest {
    @Test
    void deletionRequiresItsOwnPermissionAndUsesAuthenticatedTenant() throws Exception {
        UUID tenantId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        var orders = mock(OrderService.class);
        var tokens = mock(JwtTokenValidator.class);
        var canUpdate = claims(tenantId, userId, "order:update", "order:cancel");
        var canDelete = claims(tenantId, userId, "order:delete");
        when(tokens.parseAndValidate("Bearer can-update")).thenReturn(canUpdate);
        when(tokens.parseAndValidate("Bearer can-delete")).thenReturn(canDelete);

        var mvc = MockMvcBuilders.standaloneSetup(new OrderController(orders, null, null))
                .addInterceptors(new TenantRequestInterceptor(tokens))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(delete("/api/orders/{orderId}", orderId).header("Authorization", "Bearer can-update"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(orders);

        mvc.perform(delete("/api/orders/{orderId}", orderId).header("Authorization", "Bearer can-delete"))
                .andExpect(status().isNoContent());
        verify(orders).deleteOrder(orderId, tenantId, userId);
    }

    @Test
    void formerCancellationRouteIsNotMapped() throws Exception {
        var orders = mock(OrderService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new OrderController(orders, null, null)).build();

        mvc.perform(patch("/api/orders/{orderId}/cancel", UUID.randomUUID()))
                .andExpect(status().isNotFound());
        verifyNoInteractions(orders);
    }

    @Test
    void batchDeleteRequiresDeletePermissionAndReturnsBlockedIds() throws Exception {
        UUID tenantId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        var orders = mock(OrderService.class);
        var tokens = mock(JwtTokenValidator.class);
        var canUpdate = claims(tenantId, userId, "order:update");
        var canDelete = claims(tenantId, userId, "order:delete");
        when(tokens.parseAndValidate("Bearer can-update")).thenReturn(canUpdate);
        when(tokens.parseAndValidate("Bearer can-delete")).thenReturn(canDelete);
        when(orders.deleteOrders(List.of(orderId), tenantId, userId)).thenReturn(List.of(orderId));
        var mvc = batchMvc(orders, tokens);
        String body = "{\"order_ids\":[\"%s\"]}".formatted(orderId);

        mvc.perform(post("/api/orders/batch/delete").header("Authorization", "Bearer can-update")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        verifyNoInteractions(orders);

        mvc.perform(post("/api/orders/batch/delete").header("Authorization", "Bearer can-delete")
                .contentType(MediaType.APPLICATION_JSON).content("{\"order_ids\":[]}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(orders);

        mvc.perform(post("/api/orders/batch/delete").header("Authorization", "Bearer can-delete")
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.data[0]").value(orderId.toString()));
        verify(orders).deleteOrders(List.of(orderId), tenantId, userId);
    }

    @Test
    void batchPriorityUsesTheAuthenticatedTenantAndUpdatePermission() throws Exception {
        UUID tenantId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID orderId = UUID.randomUUID();
        var orders = mock(OrderService.class);
        var tokens = mock(JwtTokenValidator.class);
        var canUpdate = claims(tenantId, userId, "order:update");
        var canDelete = claims(tenantId, userId, "order:delete");
        when(tokens.parseAndValidate("Bearer can-update")).thenReturn(canUpdate);
        when(tokens.parseAndValidate("Bearer can-delete")).thenReturn(canDelete);
        var mvc = batchMvc(orders, tokens);
        String body = "{\"order_ids\":[\"%s\"],\"priority\":\"HIGH\"}".formatted(orderId);

        mvc.perform(patch("/api/orders/batch/priority").header("Authorization", "Bearer can-delete")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        verifyNoInteractions(orders);

        mvc.perform(patch("/api/orders/batch/priority").header("Authorization", "Bearer can-update")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        verify(orders).updateOrderPriorities(List.of(orderId), OrderPriority.HIGH, tenantId, userId);
    }

    private static org.springframework.test.web.servlet.MockMvc batchMvc(OrderService orders, JwtTokenValidator tokens) {
        var mapper = JsonMapper.builder().propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE).build();
        return MockMvcBuilders.standaloneSetup(new OrderController(orders, null, null))
                .addInterceptors(new TenantRequestInterceptor(tokens))
                .setControllerAdvice(new GlobalExceptionHandler())
                .setMessageConverters(new JacksonJsonHttpMessageConverter(mapper))
                .build();
    }

    private static Claims claims(UUID tenantId, UUID userId, String... permissions) {
        var claims = mock(Claims.class);
        when(claims.getSubject()).thenReturn(userId.toString());
        when(claims.get("system_role", String.class)).thenReturn("USER");
        when(claims.get("tenant_id", String.class)).thenReturn(tenantId.toString());
        when(claims.get("tenant_role", String.class)).thenReturn("OPERATOR");
        when(claims.get("permissions")).thenReturn(List.of(permissions));
        return claims;
    }
}
