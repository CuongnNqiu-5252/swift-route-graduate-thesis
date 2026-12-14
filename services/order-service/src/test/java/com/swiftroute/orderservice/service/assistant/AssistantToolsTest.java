package com.swiftroute.orderservice.service.assistant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.swiftroute.orderservice.dto.response.OrderListPageResponse;
import com.swiftroute.orderservice.dto.response.OrderResponse;
import com.swiftroute.orderservice.dto.response.PageResponse;
import com.swiftroute.orderservice.entity.DispatchPlan;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.repository.DispatchPlanRepository;
import com.swiftroute.orderservice.service.OrderService;
import com.swiftroute.orderservice.service.planning.DispatchOrchestrationService;
import com.swiftroute.orderservice.service.planning.PlanningTriggerScheduler;
import org.junit.jupiter.api.Test;

class AssistantToolsTest {
    private final AssistantToolData data = mock(AssistantToolData.class);
    private final AssistantTools tools = new AssistantTools(data);
    private final AssistantScope scope = new AssistantScope(UUID.randomUUID(), UUID.randomUUID(), "OPERATOR", true, true, null);

    @Test
    void omitsWeatherAndStopDetailsWithoutOrderPermission() {
        var names = tools.forScope(new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", false, true, null))
                .stream().map(tool -> tool.getToolDefinition().name()).toList();
        assertThat(names).doesNotContain("orders_search", "dispatch_get_weather_risks", "dispatch_get_route");
    }

    @Test
    void remainingOrdersToolUsesTheAuthorizedTenantAndAllDepots() {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        var planning = mock(PlanningTriggerScheduler.class);
        var lookup = new AssistantToolData(null, null, new ObjectMapper(), null, null, planning);
        var first = DispatchPlan.builder().id(UUID.randomUUID()).routeCode("TD-100001")
                .orders(List.of(Order.builder().build())).build();
        var second = DispatchPlan.builder().id(UUID.randomUUID()).routeCode("TD-100002")
                .orders(List.of(Order.builder().build())).build();
        when(planning.triggerManual(scope.tenantId(), null, null))
                .thenReturn(new DispatchOrchestrationService.CycleResult("PLANNED", 3, List.of(first, second)));

        var scopedTools = new AssistantTools(lookup);
        assertThat(scopedTools.forScope(scope)).noneMatch(
                tool -> tool.getToolDefinition().name().equals(AssistantTools.PLAN_REMAINING_ORDERS));
        assertThatThrownBy(() -> lookup.planRemainingOrders(scope)).isInstanceOf(AppException.class);
        var tool = scopedTools.forScope(dispatcher).stream()
                .filter(item -> item.getToolDefinition().name().equals(AssistantTools.PLAN_REMAINING_ORDERS))
                .findFirst().orElseThrow();
        assertThat(tool.call("{}")).contains("\"plannedOrders\":2", "\"eligibleOrders\":3", "TD-100001", "TD-100002");
        verify(planning).triggerManual(scope.tenantId(), null, null);
    }

    @Test
    void routesCanBeLookedUpByTheirDisplayedCode() {
        var result = new AssistantToolData.Result(Map.of("routeCode", "TD-100001"), List.of());
        when(data.routeDetailsByCode(scope, "TD-100001")).thenReturn(result);
        when(data.weatherRisksByCode(scope, "TD-100001", "tomorrow")).thenReturn(result);
        var callbacks = tools.forScope(scope);
        var details = callbacks.stream().filter(tool -> tool.getToolDefinition().name().equals("dispatch_get_route"))
                .findFirst().orElseThrow();
        var weather = callbacks.stream().filter(tool -> tool.getToolDefinition().name().equals(AssistantTools.WEATHER_RISKS))
                .findFirst().orElseThrow();
        assertThat(details.call("{\"routeCode\":\"TD-100001\"}")).contains("TD-100001");
        assertThat(weather.call("{\"routeCode\":\"TD-100001\",\"period\":\"tomorrow\"}")).contains("TD-100001");
        verify(data).routeDetailsByCode(scope, "TD-100001");
        verify(data).weatherRisksByCode(scope, "TD-100001", "tomorrow");
    }

    @Test
    void weatherToolCarriesServerScopeAndVietnamPeriod() {
        when(data.weatherRisks(scope, null, "today_afternoon")).thenReturn(new AssistantToolData.Result(
                Map.of("count", 1, "asOf", java.time.Instant.parse("2026-11-19T05:00:00Z")), List.of()));
        var tool = tools.forScope(scope).stream().filter(item -> item.getToolDefinition().name().equals("dispatch_get_weather_risks")).findFirst().orElseThrow();
        assertThat(tool.call("{\"period\":\"today_afternoon\"}")).contains("count");
        verify(data).weatherRisks(scope, null, "today_afternoon");
    }

    @Test
    void missingForecastPeriodDoesNotSilentlyQueryTheNext24Hours() throws Exception {
        var tool = tools.forScope(scope).stream().filter(item -> item.getToolDefinition().name().equals(AssistantTools.WEATHER_RISKS))
                .findFirst().orElseThrow();
        assertThat(new ObjectMapper().readTree(tool.getToolDefinition().inputSchema()).path("required").get(0).asText())
                .isEqualTo("period");
        assertThat(tool.call("{}")).contains("invalid_arguments");
        verifyNoInteractions(data);
    }

    @Test
    void invalidPagingDoesNotQueryDatabase() {
        var tool = tools.forScope(scope).stream().filter(item -> item.getToolDefinition().name().equals("orders_search")).findFirst().orElseThrow();
        assertThat(tool.call("{\"limit\":10000}")).contains("invalid_arguments");
        verifyNoInteractions(data);
    }

    @Test
    void routeReferenceUsesFrontendContractEvenWithSnakeCaseMapper() throws Exception {
        var json = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
        UUID id = UUID.randomUUID();
        var encoded = json.writeValueAsString(new AssistantToolData.Reference(id, "Route"));
        assertThat(json.readTree(encoded).path("planId").asText()).isEqualTo(id.toString());
        assertThat(json.readValue(encoded, AssistantToolData.Reference.class).planId()).isEqualTo(id);
    }

    @Test
    void orderLookupOnlyIncludesCurrentTenantRouteWithRoutePermission() {
        var orders = mock(OrderService.class);
        var plans = mock(DispatchPlanRepository.class);
        var json = new ObjectMapper();
        var lookup = new AssistantToolData(orders, plans, json, null, null, null);
        var order = mock(OrderResponse.class);
        UUID planId = UUID.randomUUID();
        when(order.orderCode()).thenReturn("DH-100002");
        when(order.dispatchPlanId()).thenReturn(planId);
        when(orders.getOrderPage(scope.tenantId(), null, null, "DH-100002", List.of(), 0, 10))
                .thenReturn(new OrderListPageResponse(new PageResponse<>(List.of(order), 0, 10, 1, 1, true, true),
                        Map.of()));
        var plan = mock(DispatchPlan.class);
        when(plan.getId()).thenReturn(planId);
        when(plan.getRouteCode()).thenReturn("TD-100001");
        when(plans.findAllByTenantIdAndIdIn(scope.tenantId(), List.of(planId))).thenReturn(List.of(plan));

        var fact = json.valueToTree(lookup.searchOrders(scope, "DH-100002", null, 0, 10).facts())
                .path("orders").get(0);
        assertThat(fact.path("routeAssigned").asBoolean()).isTrue();
        assertThat(fact.path("routeCode").asText()).isEqualTo("TD-100001");
        assertThat(fact.path("planId").asText()).isEqualTo(planId.toString());
        verify(plans).findAllByTenantIdAndIdIn(scope.tenantId(), List.of(planId));

        var ordersOnly = new AssistantScope(scope.tenantId(), scope.userId(), scope.role(), true, false, null);
        var restricted = json.valueToTree(lookup.searchOrders(ordersOnly, "DH-100002", null, 0, 10).facts())
                .path("orders").get(0);
        assertThat(restricted.has("routeAssigned")).isFalse();
        assertThat(restricted.has("routeCode")).isFalse();
        assertThat(restricted.has("planId")).isFalse();
        verifyNoMoreInteractions(plans);
    }
}
