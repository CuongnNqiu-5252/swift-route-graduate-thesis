package com.swiftroute.orderservice.service.assistant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.ai.retry.TransientAiException;

class GeminiAssistantModelTest {
    @Test
    void usesConfiguredModelForToolSelection() {
        var assistant = new GeminiAssistantModel("", "custom-test-model");
        assertThat(assistant.toolSelectionOptions(List.of()).getModel()).isEqualTo("custom-test-model");
    }

    @Test
    void retriesTransientProviderFailuresOnlyOnce() {
        var attempts = new AtomicInteger();

        assertThatThrownBy(() -> GeminiAssistantModel.retryTemplate().execute(() -> {
            attempts.incrementAndGet();
            throw new TransientAiException("Provider temporarily unavailable");
        })).hasCauseInstanceOf(TransientAiException.class);

        assertThat(attempts).hasValue(2);
    }
}
