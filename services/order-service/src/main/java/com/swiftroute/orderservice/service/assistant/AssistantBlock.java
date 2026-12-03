package com.swiftroute.orderservice.service.assistant;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Structured UI block sent in the {@code blocks} SSE event alongside the prose answer.
 * Blocks are built deterministically from tool results, never from free-text model output.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public sealed interface AssistantBlock {

    String type();

    enum Tone {
        NEUTRAL, INFO, POSITIVE, WARNING, CRITICAL;

        @JsonValue
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    enum ColumnKind {
        TEXT, CODE, NUMBER, BADGE, DATETIME;

        @JsonValue
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    enum Align {
        LEFT, RIGHT;

        @JsonValue
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /** {@code COMPARISON} highlights side-by-side comparison tables for 2+ routes or orders. */
    enum Variant {
        DEFAULT, COMPARISON;

        @JsonValue
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    enum EntityType {
        ORDER, ROUTE;

        @JsonValue
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Kpi(String label, String value, String unit, String sublabel, Tone tone) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record KpiGrid(@JsonProperty("type") String type, String title, List<Kpi> items) implements AssistantBlock {
        public KpiGrid(String title, List<Kpi> items) {
            this("kpi_grid", title, items);
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Column(String key, String label, Align align, ColumnKind kind) {}

    /** {@code sortValue} is an optional numeric or ISO string value used when sorting rows. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Cell(String text, Tone tone, @JsonProperty("sort_value") Object sortValue) {}

    /**
     * Map/navigation metadata for interactive table rows. Internal UUIDs live only here;
     * user-visible cell text always displays {@code DH-...} or {@code TD-...} codes.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record FocusTarget(EntityType type, UUID id, String code, @JsonProperty("plan_id") UUID planId) {}

    /** Cells are keyed by {@link Column#key()} so column ordering never shifts values. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Row(String id, Map<String, Cell> cells, @JsonProperty("focus_target") FocusTarget focusTarget) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Table(@JsonProperty("type") String type, Variant variant, String title, String subtitle,
            List<Column> columns, List<Row> rows, String footnote) implements AssistantBlock {
        public Table(Variant variant, String title, String subtitle, List<Column> columns,
                List<Row> rows, String footnote) {
            this("table", variant, title, subtitle, columns, rows, footnote);
        }
    }
}
