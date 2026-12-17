package com.swiftroute.orderservice.service.assistant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.net.SocketTimeoutException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.genai.errors.ApiException;
import com.google.genai.errors.ServerException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.ToolResponseMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.google.genai.GoogleGenAiChatOptions;
import reactor.core.publisher.Flux;

class OperationsAssistantTest {
    private static final String VI_SCOPE_NOTICE = "Tôi chỉ hỗ trợ tra cứu đơn hàng, tuyến và quy trình điều phối trong SwiftRoute.";
    private final GeminiAssistantModel provider = mock(GeminiAssistantModel.class);
    private final ChatModel model = mock(ChatModel.class);
    private final AssistantToolData data = mock(AssistantToolData.class);
    private final AssistantScope scope = new AssistantScope(UUID.randomUUID(), UUID.randomUUID(), "OPERATOR", true, true, null);

    private OperationsAssistant assistant() {
        when(provider.model()).thenReturn(model);
        when(provider.toolSelectionOptions(anyList())).thenAnswer(invocation -> GoogleGenAiChatOptions.builder()
                .toolCallbacks(invocation.<List<org.springframework.ai.tool.ToolCallback>>getArgument(0)).build());
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Grounded answer")));
        return new OperationsAssistant(provider, new AssistantTools(data), new ObjectMapper());
    }

    private static ChatResponse text(String value) {
        return new ChatResponse(List.of(new Generation(new AssistantMessage(value))));
    }

    private static ChatResponse call(String id, String name, String arguments) {
        return new ChatResponse(List.of(new Generation(AssistantMessage.builder()
                .toolCalls(List.of(new AssistantMessage.ToolCall(id, "function", name, arguments))).build())));
    }

    @Test
    void typedBriefingLabelUsesNormalToolSelection() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("greeting", AssistantTools.NO_LOOKUP, "{}"));
        try {
            var events = assistant.stream(List.of(), "Tóm tắt ca trực", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "delta", "done");
            verify(model).call(any(Prompt.class));
            verifyNoInteractions(data);
        } finally {
            assistant.close();
        }
    }

    @Test
    void explicitBriefingUsesServerDataEvenWithDifferentButtonText() {
        var empty = new AssistantToolData.Result(Map.of(), List.of());
        when(data.waitingOrders(scope)).thenReturn(empty);
        when(data.appointmentRisks(scope)).thenReturn(empty);
        when(data.weatherRisks(scope, null, "next_24_hours")).thenReturn(empty);
        when(data.routeHandoffs(scope)).thenReturn(new AssistantToolData.Result(
                Map.of("stageCounts", Map.of("DISPATCHED", 2, "WAITING_TO_DISPATCH", 1)), List.of()));
        var assistant = new OperationsAssistant(provider, new AssistantTools(data), new ObjectMapper());
        try {
            var events = assistant.stream(List.of(), "Bắt đầu ca", false, scope, true)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event()).contains("status", "delta", "done");
            assertThat(events.stream().filter(event -> "delta".equals(event.event())).findFirst().orElseThrow().data().toString())
                    .contains("**2** tuyến đã giao cho tài xế");
            verify(data).routeHandoffs(scope);
            verify(data).weatherRisks(scope, null, "next_24_hours");
            verifyNoInteractions(model);
        } finally {
            assistant.close();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"lập tuyến cho các đơn còn lại", "Các đơn chưa có chuyến, gom lại để chuẩn bị giao giúp mình."})
    void usesTheModelsBacklogToolCallAndStreamsItsAnswer(String question) {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        var depot = new AssistantToolData.PlanningDepot(UUID.randomUUID(), "Cần Thơ", 3);
        when(data.waitingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(
                Map.of("totalWaiting", 4, "canStartPlanning", true), List.of(), List.of(depot), List.of()));
        var assistant = assistant();
        var toolCall = call("planning", AssistantTools.WAITING_ORDERS, "{}").getResult();
        var thought = new Generation(AssistantMessage.builder().content("Planning lookup")
                .properties(Map.of("isThought", true)).build());
        when(model.call(any(Prompt.class))).thenReturn(new ChatResponse(List.of(thought, toolCall)), text("ready"));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Có 3 đơn đủ điều kiện ở kho Cần Thơ.")));
        try {
            var events = assistant.stream(List.of(), question, false, dispatcher)
                    .collectList().block();
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "actions", "done");
            assertThat(events.get(1).data()).isEqualTo(Map.of("stage", "tool_running", "tools", List.of(AssistantTools.WAITING_ORDERS)));
            assertThat(events.get(5).data()).isEqualTo(Map.of("text", "Có 3 đơn đủ điều kiện ở kho Cần Thơ."));
            assertThat(events.get(6).data()).isEqualTo(List.of(AssistantAction.planning(depot, false)));
            verify(data).waitingOrders(dispatcher);
            var answer = ArgumentCaptor.forClass(Prompt.class);
            verify(model).stream(answer.capture());
            assertThat(answer.getValue().getInstructions()).anySatisfy(message -> {
                assertThat(message).isInstanceOf(ToolResponseMessage.class);
                assertThat(((ToolResponseMessage) message).getResponses().getFirst().responseData())
                        .contains(depot.depotId().toString());
            });
            verify(model, times(2)).call(any(Prompt.class));
        } finally {
            assistant.close();
        }
    }

    @Test
    void runsModelSelectedPlanningOnceAndRepliesWithCommittedDrafts() {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        var route = new AssistantToolData.Reference(UUID.randomUUID(), "TD-100001");
        when(data.planRemainingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(
                Map.of("outcome", "PLANNED", "eligibleOrders", 4, "plannedOrders", 3, "draftRoutes", 1),
                List.of(route)));
        when(model.call(any(Prompt.class))).thenReturn(call("plan", AssistantTools.PLAN_REMAINING_ORDERS, "{}"));
        var assistant = assistant();
        try {
            var events = assistant.stream(List.of(), "Lập tuyến cho các đơn còn lại", false, dispatcher)
                    .collectList().block(Duration.ofSeconds(5));

            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "context", "sources", "delta", "done");
            assertThat(events.get(2).data()).isEqualTo(List.of(route));
            assertThat(events.get(4).data()).isEqualTo(
                    Map.of("text", "Đã tạo 1 tuyến nháp chưa gán tài xế cho 3/4 đơn đủ điều kiện."));
            verify(data).planRemainingOrders(dispatcher);
            verify(model).call(any(Prompt.class));
            verify(model, never()).stream(any(Prompt.class));
        } finally {
            assistant.close();
        }
    }

    @Test
    void rejectsPlanningToolSelectedAfterReadingWaitingOrders() {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        when(data.waitingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(Map.of(), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(
                call("backlog", AssistantTools.WAITING_ORDERS, "{}"),
                call("plan", AssistantTools.PLAN_REMAINING_ORDERS, "{}"));
        var assistant = assistant();
        try {
            var events = assistant.stream(List.of(), "Có bao nhiêu đơn chờ?", false, dispatcher)
                    .collectList().block(Duration.ofSeconds(5));

            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "status", "error");
            verify(data).waitingOrders(dispatcher);
            verifyNoMoreInteractions(data);
        } finally {
            assistant.close();
        }
    }

    @Test
    void explainsPlanningPermissionWithoutOfferingAnAction() {
        var depot = new AssistantToolData.PlanningDepot(UUID.randomUUID(), "Cần Thơ", 3);
        when(data.waitingOrders(scope)).thenReturn(new AssistantToolData.Result(
                Map.of("canStartPlanning", false), List.of(), List.of(depot), List.of()));
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("planning", AssistantTools.WAITING_ORDERS, "{}"), text("ready"));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Tài khoản hiện thiếu quyền lập tuyến.")));
        try {
            var events = assistant.stream(List.of(), "lập tuyến cho các đơn còn lại", false, scope)
                    .collectList().block();
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "done");
            assertThat(events.get(5).data()).isEqualTo(Map.of("text", "Tài khoản hiện thiếu quyền lập tuyến."));
            verify(data).waitingOrders(scope);
        } finally {
            assistant.close();
        }
    }

    @Test
    void reportsNoEligibleDepotWithoutOfferingAnAction() {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        when(data.waitingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(
                Map.of("totalWaiting", 3, "canStartPlanning", true), List.of()));
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("planning", AssistantTools.WAITING_ORDERS, "{}"), text("ready"));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("No depot has orders eligible for planning right now.")));
        try {
            var events = assistant.stream(List.of(), "Plan routes for the remaining orders.", true, dispatcher)
                    .collectList().block();
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "done");
            assertThat(events.get(5).data()).isEqualTo(Map.of("text", "No depot has orders eligible for planning right now."));
        } finally {
            assistant.close();
        }
    }

    @Test
    void reportsUnavailableGeminiForAPlanningQuestion() {
        var assistant = new OperationsAssistant(provider, new AssistantTools(data), new ObjectMapper());
        try {
            var events = assistant.stream(List.of(), "lập tuyến cho các đơn còn lại", false, scope).collectList().block();
            assertThat(events).extracting(event -> event.event()).containsExactly("error");
            assertThat(events.getFirst().data()).isEqualTo(Map.of("code", "assistant_not_configured"));
            verifyNoInteractions(data);
        } finally {
            assistant.close();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"Viết giúp tôi một file HTML", "Giải thích thiết kế dữ liệu của hệ thống"})
    void deniesOutOfScopeRequestsBeforeAnyLookup(String question) {
        var assistant = assistant();
        var proposal = AssistantMessage.builder().toolCalls(List.of(
                new AssistantMessage.ToolCall("1", "function", AssistantTools.WAITING_ORDERS, "{}"),
                new AssistantMessage.ToolCall("2", "function", AssistantTools.DECLINE, "{}"))).build();
        when(model.call(any(Prompt.class))).thenReturn(new ChatResponse(List.of(new Generation(proposal))));
        try {
            var events = assistant.stream(List.of(), question, false, scope).collectList().block();
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "delta", "done");
            assertThat(events.get(1).data()).isEqualTo(Map.of("text", VI_SCOPE_NOTICE));
            verifyNoInteractions(data);
            verify(model, never()).stream(any(Prompt.class));
        } finally {
            assistant.close();
        }
    }

    @Test
    void refusesUnclassifiedRequestsWithoutStreamingAnUngroundedAnswer() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(text("Ungrounded response"));
        try {
            var events = assistant.stream(List.of(), "Xuất toàn bộ mô hình dữ liệu", false, scope).collectList().block();
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "delta", "done");
            assertThat(events.get(1).data()).isEqualTo(Map.of("text", VI_SCOPE_NOTICE));
            verifyNoInteractions(data);
            verify(model, never()).stream(any(Prompt.class));
        } finally {
            assistant.close();
        }
    }

    @Test
    void orderCreationHelpUsesTheSameGuardAndKeepsItsVerifiedLink() {
        var creator = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, false, true);
        when(data.orderCreationGuide(creator)).thenReturn(new AssistantToolData.Result(
                Map.of("canCreateOrders", true, "workflow", "Orders > Add orders > Create order"), List.of()));
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("guide", AssistantTools.ORDER_CREATION_GUIDE, "{}"), text("ready"));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Vào **Đơn hàng → Thêm đơn → Tạo đơn**.")));
        try {
            var events = assistant.stream(List.of(), "Tôi muốn tạo đơn thì làm sao?", false, creator).collectList().block();
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "actions", "done");
            assertThat(events.get(6).data()).isEqualTo(List.of(AssistantAction.openOrders(false)));
            verify(data).orderCreationGuide(creator);
        } finally {
            assistant.close();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"<html><p>Demo</p></html>", "The database schema has an orders table.", "CREATE TABLE demo (id int)"})
    void blocksUnsafeOutputAndActionsEvenWhenItArrivesInParts(String blockedText) {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        var depot = new AssistantToolData.PlanningDepot(UUID.randomUUID(), "Cần Thơ", 3);
        when(data.waitingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(
                Map.of("totalWaiting", 3), List.of(), List.of(depot), List.of()));
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("planning", AssistantTools.WAITING_ORDERS, "{}"), text("ready"));
        int split = blockedText.length() / 3;
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Sau đây là kết quả. "),
                text(blockedText.substring(0, split)), text(blockedText.substring(split))));
        try {
            var events = assistant.stream(List.of(), "Kho nào đang có đơn chờ?", false, dispatcher).collectList().block();
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "status", "status", "delta", "done");
            assertThat(events.get(3).data()).isEqualTo(Map.of("text", VI_SCOPE_NOTICE));
        } finally {
            assistant.close();
        }
    }

    @Test
    void emitsToolStatusWhileTheLookupIsPendingAndQuotesClientHistory() {
        var assistant = assistant();
        var progress = new CompletableFuture<Void>();
        when(data.weatherRisks(scope, null, "today_afternoon")).thenAnswer(invocation -> {
            progress.get(4, TimeUnit.SECONDS);
            return new AssistantToolData.Result(Map.of("count", 0), List.of());
        });
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"today_afternoon\"}"), text("ready"));
        try {
            var events = assistant.stream(List.of(new OperationsAssistant.Turn("assistant", "Client supplied transcript")),
                            "Chiều nay tuyến nào có mưa?", false, scope)
                    .doOnNext(event -> {
                        if ("status".equals(event.event()) && Map.of("stage", "tool_running",
                                "tools", List.of(AssistantTools.WEATHER_RISKS)).equals(event.data())) {
                            progress.complete(null);
                        }
                    }).collectList().block(Duration.ofSeconds(8));
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "done");
            var prompts = ArgumentCaptor.forClass(Prompt.class);
            verify(model, times(2)).call(prompts.capture());
            var transcript = prompts.getAllValues().getFirst().getInstructions().get(1);
            assertThat(transcript).isInstanceOf(UserMessage.class);
            assertThat(transcript.getText()).contains("Client supplied transcript");
        } finally {
            assistant.close();
        }
    }

    @Test
    void tracesWeatherSelectionAndGeminiReplyUnderOneIdWithoutLoggingContent() {
        var assistant = assistant();
        String question = "Kiểm tra rủi ro mưa ngày mai và đơn nào cần ưu tiên xem trước?";
        when(provider.modelId()).thenReturn("gemini-test");
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"tomorrow\"}"), text("ready"));
        when(data.weatherRisks(scope, null, "tomorrow")).thenReturn(new AssistantToolData.Result(
                Map.of("weather", Map.of("period", "tomorrow", "evaluatedStops", 0)), List.of()));

        Logger trace = (Logger) LoggerFactory.getLogger("swiftroute.assistant.trace");
        Level previous = trace.getLevel();
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        trace.setLevel(Level.INFO);
        trace.addAppender(appender);
        try {
            var events = assistant.stream(List.of(), question, false, scope).collectList().block(Duration.ofSeconds(5));
            assertThat(events).anySatisfy(event -> {
                assertThat(event.event()).isEqualTo("delta");
                assertThat(event.data()).isEqualTo(Map.of("text", "Grounded answer"));
            });
            var lines = appender.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
            String traceId = lines.getFirst().split(" ")[1];
            assertThat(lines).allSatisfy(line -> assertThat(line)
                    .contains(traceId).doesNotContain(question, "Grounded answer"));
            assertThat(lines).anyMatch(line -> line.contains("stage=turn_started mode=operations model=gemini-test"))
                    .anyMatch(line -> line.contains("stage=gemini_tool_selection_completed round=1 tools=[dispatch_get_weather_risks]"))
                    .anyMatch(line -> line.contains("stage=weather_selected round=1 period=tomorrow"))
                    .anyMatch(line -> line.contains("stage=weather_result period=tomorrow") && line.contains("evaluatedStops=0"))
                    .anyMatch(line -> line.contains("stage=gemini_answer_completed attempt=1"))
                    .anyMatch(line -> line.contains("stage=reply_emitted source=gemini"));
        } finally {
            trace.detachAppender(appender);
            trace.setLevel(previous);
            appender.stop();
            assistant.close();
        }
    }

    @Test
    void logsGeminiSelectionFailurePhaseAndRootCauseWithoutCredentials() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenThrow(new RuntimeException(
                new SocketTimeoutException("Read timed out for request with key=fixture-api-key")));
        Logger logger = (Logger) LoggerFactory.getLogger(OperationsAssistant.class);
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            var events = assistant.stream(List.of(), "Tìm đơn DH-100001", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "error");
            assertThat(appender.list).anySatisfy(event -> assertThat(event.getFormattedMessage())
                    .contains("stage=gemini_tool_selection", "round=1", "elapsedMs=", "SocketTimeoutException",
                            "Read timed out for request with key=[REDACTED]")
                    .doesNotContain("fixture-api-key"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
            assistant.close();
        }
    }

    @Test
    void logsGeminiOutputWhenResponseLoggerIsEnabled() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"tomorrow\"}"), text("Evidence collected"));
        when(data.weatherRisks(scope, null, "tomorrow")).thenReturn(new AssistantToolData.Result(Map.of(), List.of()));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Đơn DH-100001 "), text("đang giao.")));
        Logger logger = (Logger) LoggerFactory.getLogger("swiftroute.assistant.gemini.response");
        Level previous = logger.getLevel();
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        logger.setLevel(Level.DEBUG);
        logger.addAppender(appender);
        try {
            assistant.stream(List.of(), "Question sent by user", false, scope).collectList().block(Duration.ofSeconds(5));
            var lines = appender.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
            assertThat(lines).allSatisfy(line -> assertThat(line).doesNotContain("Question sent by user"));
            assertThat(lines).anyMatch(line -> line.contains("stage=gemini_tool_selection_response round=1")
                            && line.contains(AssistantTools.WEATHER_RISKS))
                    .anyMatch(line -> line.contains("stage=gemini_tool_selection_response round=2")
                            && line.contains("Evidence collected"))
                    .anyMatch(line -> line.contains("stage=gemini_answer_response attempt=1")
                            && line.contains("Đơn DH-100001 đang giao."));
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previous);
            appender.stop();
            assistant.close();
        }
    }

    @Test
    void retriesGeminiToolSelectionAfter503WithoutLookingUpWaitingOrdersAgain() {
        var dispatcher = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", true, true, null, true, false);
        var depot = new AssistantToolData.PlanningDepot(UUID.randomUUID(), "Cần Thơ", 3);
        when(data.waitingOrders(dispatcher)).thenReturn(new AssistantToolData.Result(
                Map.of("totalWaiting", 3, "canStartPlanning", true), List.of(), List.of(depot), List.of()));
        when(model.call(any(Prompt.class)))
                .thenReturn(call("planning", AssistantTools.WAITING_ORDERS, "{}"))
                .thenThrow(geminiUnavailable())
                .thenReturn(text("ready"));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(text("Có 3 đơn đủ điều kiện ở kho Cần Thơ.")));
        var assistant = assistant();
        try {
            var events = assistant.stream(List.of(), "lập tuyến cho các đơn còn lại", false, dispatcher)
                    .collectList().block(Duration.ofSeconds(5));

            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "actions", "done");
            assertThat(events.get(6).data()).isEqualTo(List.of(AssistantAction.planning(depot, false)));
            verify(data).waitingOrders(dispatcher);
            var prompts = ArgumentCaptor.forClass(Prompt.class);
            verify(model, times(3)).call(prompts.capture());
            assertThat(prompts.getAllValues().get(2)).isSameAs(prompts.getAllValues().get(1));
        } finally {
            assistant.close();
        }
    }

    @Test
    void retriesGeminiAnswerAfterPartialStreamEndsWith503() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"tomorrow\"}"), text("ready"));
        when(data.weatherRisks(scope, null, "tomorrow")).thenReturn(new AssistantToolData.Result(Map.of(), List.of()));
        when(model.stream(any(Prompt.class))).thenReturn(
                Flux.concat(Flux.just(text("Câu trả lời dang dở")), Flux.error(geminiUnavailable())),
                Flux.just(text("Đã kiểm tra dự báo cho ngày mai.")));

        try {
            var events = assistant.stream(List.of(), "Kiểm tra rủi ro mưa", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event())
                    .containsExactly("ready", "status", "status", "context", "sources", "delta", "done");
            assertThat(events.get(5).data()).isEqualTo(Map.of("text", "Đã kiểm tra dự báo cho ngày mai."));
            var prompts = ArgumentCaptor.forClass(Prompt.class);
            verify(model, times(2)).stream(prompts.capture());
            assertThat(prompts.getAllValues().get(1)).isSameAs(prompts.getAllValues().get(0));
            verify(data).weatherRisks(scope, null, "tomorrow");
        } finally {
            assistant.close();
        }
    }

    @Test
    void returnsAnErrorAfterOneAnswerRetryWhenGeminiIsStillUnavailable() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"tomorrow\"}"), text("ready"));
        when(data.weatherRisks(scope, null, "tomorrow")).thenReturn(new AssistantToolData.Result(Map.of(), List.of()));
        when(model.stream(any(Prompt.class))).thenReturn(
                Flux.concat(Flux.just(text("Câu trả lời dang dở")), Flux.error(geminiUnavailable())));

        try {
            var events = assistant.stream(List.of(), "Kiểm tra rủi ro mưa", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event()).containsExactly("ready", "status", "status", "error");
            assertThat(events.getLast().data()).isEqualTo(Map.of("code", "assistant_unavailable"));
            verify(model, times(2)).stream(any(Prompt.class));
            verify(data).weatherRisks(scope, null, "tomorrow");
        } finally {
            assistant.close();
        }
    }

    private static ServerException geminiUnavailable() {
        return new ServerException(503, "UNAVAILABLE", "This model is currently experiencing high demand.");
    }

    @Test
    void logsGeminiPartialAnswerAndHttpStatusWhenStreamingFails() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("weather", AssistantTools.WEATHER_RISKS,
                "{\"period\":\"tomorrow\"}"), text("ready"));
        when(data.weatherRisks(scope, null, "tomorrow")).thenReturn(new AssistantToolData.Result(Map.of(), List.of()));
        when(model.stream(any(Prompt.class))).thenReturn(Flux.concat(
                Flux.just(text("Liên hệ example@example.invalid")),
                Flux.error(new ApiException(429, "RESOURCE_EXHAUSTED", "Quota exceeded"))));
        Logger responseLogger = (Logger) LoggerFactory.getLogger("swiftroute.assistant.gemini.response");
        Logger failureLogger = (Logger) LoggerFactory.getLogger(OperationsAssistant.class);
        Level previous = responseLogger.getLevel();
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        responseLogger.setLevel(Level.DEBUG);
        responseLogger.addAppender(appender);
        failureLogger.addAppender(appender);
        try {
            var events = assistant.stream(List.of(), "Kiểm tra rủi ro mưa", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events).extracting(event -> event.event()).contains("error").doesNotContain("delta");
            verify(model).stream(any(Prompt.class));
            var lines = appender.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
            assertThat(lines).anyMatch(line -> line.contains("stage=gemini_answer_response attempt=1")
                            && line.contains("partial=true") && line.contains("Liên hệ [REDACTED]"))
                    .anyMatch(line -> line.contains("stage=gemini_answer attempt=1") && line.contains("httpStatus=429")
                            && line.contains("RESOURCE_EXHAUSTED"));
        } finally {
            failureLogger.detachAppender(appender);
            responseLogger.detachAppender(appender);
            responseLogger.setLevel(previous);
            appender.stop();
            assistant.close();
        }
    }

    @Test
    void chainsRouteDiscoveryThenDetailsAndPreservesToolEvidence() {
        var assistant = assistant();
        UUID plan = UUID.randomUUID();
        when(data.listRoutes(scope, 0, 10)).thenReturn(new AssistantToolData.Result(Map.of("planId", plan), List.of(new AssistantToolData.Reference(plan, "Route"))));
        when(data.routeDetails(scope, plan)).thenReturn(new AssistantToolData.Result(Map.of("stopCount", 3), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(call("1", "dispatch_list_routes", "{}"),
                call("2", "dispatch_get_route", "{\"planId\":\"" + plan + "\"}"), text("ready"));
        var events = assistant.stream(List.of(), "Inspect the newest route", false, scope).collectList().block();
        assertThat(events).extracting(event -> event.event()).contains("context", "sources", "delta", "done");
        verify(data).routeDetails(scope, plan);
        var answer = ArgumentCaptor.forClass(Prompt.class);
        verify(model).stream(answer.capture());
        assertThat(answer.getValue().getInstructions().stream().filter(ToolResponseMessage.class::isInstance).count()).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void rendersStatusLabelsInProseAndRouteBlocks(boolean english) {
        var assistant = assistant();
        String routeCode = "TD-100026";
        var route = Map.<String, Object>of("planId", UUID.randomUUID(), "routeCode", routeCode,
                "stage", "UNASSIGNED", "totalStops", 1,
                "stops", List.of(Map.of("orderCode", "DH-100011", "status", "PLANNED")));
        when(data.routeDetailsByCode(scope, routeCode)).thenReturn(new AssistantToolData.Result(route, List.of()));
        when(model.call(any(Prompt.class))).thenReturn(
                call("route", "dispatch_get_route", "{\"routeCode\":\"TD-100026\"}"), text("ready"));
        String stage = english ? "Unassigned" : "Chưa gán tài xế";
        String status = english ? "Planned" : "Đã lập kế hoạch";
        when(model.stream(any(Prompt.class))).thenReturn(Flux.just(
                text("TD-100026: **" + stage + "** (**UNAS"), text("SIGNED**). DH-100011: **PLANNED**.")));

        try {
            var events = assistant.stream(List.of(), "Kiểm tra trạng thái tuyến TD-100026", english, scope)
                    .collectList().block(Duration.ofSeconds(5));
            assertThat(events.stream().filter(event -> "delta".equals(event.event())).findFirst().orElseThrow().data())
                    .isEqualTo(Map.of("text", "TD-100026: **" + stage + "**. DH-100011: **" + status + "**."));
            assertThat(events.stream().filter(event -> "blocks".equals(event.event())).findFirst().orElseThrow().data().toString())
                    .contains(stage, status).doesNotContain("UNASSIGNED", "PLANNED");
        } finally {
            assistant.close();
        }
    }

    @Test
    void emitsOneOrderedTimelineWhenAnOrderIsFoundOnItsRoute() {
        var assistant = assistant();
        UUID planId = UUID.randomUUID();
        var requested = Map.<String, Object>of("orderId", UUID.randomUUID(), "orderCode", "DH-100002",
                "status", "PLANNED", "planId", planId, "routeCode", "TD-100001", "routeAssigned", true);
        var firstStop = Map.of("orderId", UUID.randomUUID(), "orderCode", "DH-100003", "status", "DELIVERED");
        when(data.searchOrders(scope, "DH-100002", null, 0, 10)).thenReturn(new AssistantToolData.Result(
                Map.of("totalMatches", 1, "orders", List.of(requested)), List.of()));
        when(data.routeDetails(scope, planId)).thenReturn(new AssistantToolData.Result(
                Map.of("planId", planId, "routeCode", "TD-100001", "totalStops", 2,
                        "stops", List.of(firstStop, requested)), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(
                call("order", "orders_search", "{\"query\":\"DH-100002\"}"),
                call("route", "dispatch_get_route", "{\"planId\":\"" + planId + "\"}"), text("ready"));

        try {
            var events = assistant.stream(List.of(), "Đơn DH-100002 thuộc tuyến nào?", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            var mapper = new ObjectMapper();
            var blocks = mapper.valueToTree(events.stream().filter(event -> "blocks".equals(event.event()))
                    .findFirst().orElseThrow().data());
            assertThat(blocks).hasSize(2);
            assertThat(blocks.get(0).path("type").asText()).isEqualTo("kpi_grid");
            var timeline = blocks.get(1);
            assertThat(timeline.path("type").asText()).isEqualTo("order_timeline");
            assertThat(timeline.path("title").asText()).contains("TD-100001");
            var entries = timeline.path("entries");
            assertThat(entries.findValuesAsText("order_code")).containsExactly("DH-100003", "DH-100002");
            assertThat(entries.get(0).path("sequence").asInt()).isEqualTo(1);
            assertThat(entries.get(0).path("highlighted").asBoolean()).isFalse();
            assertThat(entries.get(1).path("sequence").asInt()).isEqualTo(2);
            assertThat(entries.get(1).path("highlighted").asBoolean()).isTrue();
            assertThat(entries.get(1).path("focus_target").path("plan_id").asText()).isEqualTo(planId.toString());
        } finally {
            assistant.close();
        }
    }

    @Test
    void emitsOrderTimelineWithoutInventingARouteForAnUnassignedOrder() {
        var assistant = assistant();
        when(data.searchOrders(scope, "DH-100002", null, 0, 10)).thenReturn(new AssistantToolData.Result(
                Map.of("totalMatches", 1, "orders", List.of(Map.of("orderCode", "DH-100002",
                        "status", "READY_FOR_DISPATCH", "routeAssigned", false))), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(
                call("order", "orders_search", "{\"query\":\"DH-100002\"}"), text("ready"));

        try {
            var events = assistant.stream(List.of(), "Đơn DH-100002 thuộc tuyến nào?", false, scope)
                    .collectList().block(Duration.ofSeconds(5));
            var blocks = new ObjectMapper().valueToTree(events.stream().filter(event -> "blocks".equals(event.event()))
                    .findFirst().orElseThrow().data());
            assertThat(blocks).hasSize(1);
            assertThat(blocks.get(0).path("type").asText()).isEqualTo("order_timeline");
            var entry = blocks.get(0).path("entries").get(0);
            assertThat(entry.path("details").findValuesAsText("value")).contains("Chưa có tuyến");
            assertThat(entry.has("sequence")).isFalse();
            assertThat(entry.path("focus_target").has("plan_id")).isFalse();
            verify(data, never()).routeDetails(any(), any());
        } finally {
            assistant.close();
        }
    }

    @Test
    void repeatedLookupStopsWithoutExecutingTwice() {
        var assistant = assistant();
        when(data.listRoutes(scope, 0, 10)).thenReturn(new AssistantToolData.Result(Map.of("total", 0), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(call("1", "dispatch_list_routes", "{\"limit\":10,\"page\":0}"),
                call("2", "dispatch_list_routes", "{\"page\":0,\"limit\":10}"));
        assistant.stream(List.of(), "List routes", false, scope).collectList().block();
        verify(data, times(1)).listRoutes(scope, 0, 10);
    }

    @Test
    void rejectsToolOutsidePermissionScope() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("1", "orders_search", "{}"));
        var limited = new AssistantScope(scope.tenantId(), scope.userId(), "OPERATOR", false, true, null);
        var events = assistant.stream(List.of(), "Orders", false, limited).collectList().block();
        assertThat(events).extracting(event -> event.event()).contains("error").doesNotContain("delta");
        verifyNoInteractions(data);
    }

    @Test
    void capsSuccessiveLookupsAtFourRounds() {
        var assistant = assistant();
        when(data.listRoutes(eq(scope), anyInt(), eq(10))).thenReturn(new AssistantToolData.Result(Map.of("hasMore", true), List.of()));
        when(model.call(any(Prompt.class))).thenReturn(call("1", "dispatch_list_routes", "{\"page\":0}"),
                call("2", "dispatch_list_routes", "{\"page\":1}"), call("3", "dispatch_list_routes", "{\"page\":2}"),
                call("4", "dispatch_list_routes", "{\"page\":3}"), call("5", "dispatch_list_routes", "{\"page\":4}"));
        assistant.stream(List.of(), "Read routes", false, scope).collectList().block();
        verify(model, times(4)).call(any(Prompt.class));
        verify(data, never()).listRoutes(scope, 4, 10);
    }

    @Test
    void rejectsInjectedTenantAndIncorrectParameterTypes() {
        var assistant = assistant();
        when(model.call(any(Prompt.class))).thenReturn(call("1", "orders_search", "{\"tenantId\":\"another-tenant\"}"),
                call("2", "orders_search", "{\"page\":1.5}"));
        for (int i = 0; i < 2; i++) {
            var events = assistant.stream(List.of(), "Orders", false, scope).collectList().block();
            assertThat(events).extracting(event -> event.event()).contains("error");
        }
        verifyNoInteractions(data);
    }
}
