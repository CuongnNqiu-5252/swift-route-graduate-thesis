package com.swiftroute.orderservice.service.assistant;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * An order or route attached to the question from the dispatch UI (drag-and-drop or "Ask AI").
 * Client-supplied fields are untrusted data that only identify which entity tools should inspect.
 */
public record AssistantAttachment(Type type, UUID id, String code, String label, UUID planId) {
    public enum Type { ORDER, ROUTE }

    /** Compact map passed into the tool-routing prompt; absent optional fields are omitted. */
    Map<String, Object> asPromptData() {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("type", type.name().toLowerCase(Locale.ROOT));
        data.put("code", code);
        if (id != null) data.put("id", id);
        if (planId != null) data.put("plan_id", planId);
        if (label != null && !label.isBlank()) data.put("label", label);
        return data;
    }
}
