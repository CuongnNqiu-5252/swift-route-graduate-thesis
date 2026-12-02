package com.swiftroute.orderservice.service.assistant;

import java.time.Duration;
import java.util.List;

import com.google.genai.Client;
import com.google.genai.types.HttpOptions;
import com.google.genai.types.HttpRetryOptions;
import jakarta.annotation.PreDestroy;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.google.genai.GoogleGenAiChatModel;
import org.springframework.ai.google.genai.GoogleGenAiChatOptions;
import org.springframework.ai.google.genai.GoogleGenAiChatOptions.ToolChoice;
import org.springframework.ai.google.genai.common.GoogleGenAiThinkingLevel;
import org.springframework.ai.retry.TransientAiException;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.retry.RetryPolicy;
import org.springframework.core.retry.RetryTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;

@Component
public class GeminiAssistantModel {
    private static final int REQUEST_TIMEOUT_MILLIS = 15_000;

    private final Client client;
    private final ChatModel model;
    private final GoogleGenAiChatOptions defaults;

    public GeminiAssistantModel(@Value("${GEMINI_API_KEY:}") String apiKey,
            @Value("${assistant.gemini.model}") String modelId) {
        client = apiKey.isBlank() ? null : Client.builder().apiKey(apiKey.trim())
                .httpOptions(HttpOptions.builder().timeout(REQUEST_TIMEOUT_MILLIS)
                        .retryOptions(HttpRetryOptions.builder().attempts(1).build()).build())
                .build();
        defaults = GoogleGenAiChatOptions.builder().model(modelId.strip()).maxOutputTokens(1200).build();
        model = client == null ? null : GoogleGenAiChatModel.builder()
                .genAiClient(client)
                .options(defaults)
                .retryTemplate(retryTemplate())
                .build();
    }

    static RetryTemplate retryTemplate() {
        return new RetryTemplate(RetryPolicy.builder()
                .includes(TransientAiException.class, ResourceAccessException.class)
                .maxRetries(1)
                .delay(Duration.ofMillis(250))
                .build());
    }

    ChatModel model() {
        return model;
    }

    String modelId() {
        return defaults.getModel();
    }

    GoogleGenAiChatOptions toolSelectionOptions(List<ToolCallback> tools) {
        return defaults.mutate().toolCallbacks(tools)
                .toolChoice(new ToolChoice(ToolChoice.Mode.ANY, List.of()))
                .thinkingLevel(GoogleGenAiThinkingLevel.LOW)
                .maxOutputTokens(512)
                .build();
    }

    static GoogleGenAiChatOptions answerRetryOptions() {
        return GoogleGenAiChatOptions.builder()
                .thinkingLevel(GoogleGenAiThinkingLevel.LOW)
                .maxOutputTokens(4096)
                .build();
    }

    @PreDestroy
    void close() {
        if (client != null) client.close();
    }
}
