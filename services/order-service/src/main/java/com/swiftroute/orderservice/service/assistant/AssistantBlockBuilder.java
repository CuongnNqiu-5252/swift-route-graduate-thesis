package com.swiftroute.orderservice.service.assistant;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.swiftroute.orderservice.service.assistant.AssistantBlock.Align;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Cell;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Column;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.ColumnKind;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.EntityType;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.FocusTarget;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Kpi;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.KpiGrid;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.OrderTimeline;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Row;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Table;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.TimelineDetail;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.TimelineEntry;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Tone;
import com.swiftroute.orderservice.service.assistant.AssistantBlock.Variant;
import com.swiftroute.orderservice.service.assistant.OperationsAssistant.ToolReading;

/**
 * Deterministic mapper from {@link AssistantToolData} results to {@link AssistantBlock} UI structures.
 *
 * <p>Blocks are emitted only when full tool structures are present, which keeps greetings, scope
 * notices, and minimal unit-test stubs untouched. Visible cell text always uses human-readable codes
 * ({@code DH-...}, {@code TD-...}); raw UUIDs live exclusively inside {@link FocusTarget}.
 */
final class AssistantBlockBuilder {
    private static final ZoneId VIETNAM = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter TIME_ONLY = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter TIME_AND_DATE = DateTimeFormatter.ofPattern("HH:mm dd/MM");
    private static final int MAX_TEXT_LENGTH = 120;
    private static final int TIGHT_BUFFER_MINUTES = 15;
    private static final String NONE = "—";

    private static final String ORDERS_SEARCH = "orders_search";
    private static final String LIST_ROUTES = "dispatch_list_routes";
    private static final String GET_ROUTE = "dispatch_get_route";
    private static final String GET_SELECTED_ROUTE = "dispatch_get_selected_route";

    private record Badge(String vi, String en, Tone tone) {}

    private static final Map<String, Badge> ORDER_STATUS = Map.of(
            "READY_FOR_DISPATCH", new Badge("Chờ điều phối", "Ready for dispatch", Tone.WARNING),
            "PLANNED", new Badge("Đã lập kế hoạch", "Planned", Tone.INFO),
            "IN_TRANSIT", new Badge("Đang giao", "In transit", Tone.INFO),
            "DELIVERED", new Badge("Đã giao", "Delivered", Tone.POSITIVE),
            "FAILED", new Badge("Giao thất bại", "Failed", Tone.CRITICAL),
            "RETURNING", new Badge("Đang hoàn", "Returning", Tone.WARNING),
            "CANCELLED", new Badge("Đã hủy", "Cancelled", Tone.NEUTRAL),
            "RETURNED", new Badge("Đã hoàn", "Returned", Tone.NEUTRAL));

    private static final Map<String, Badge> ROUTE_STAGE = Map.of(
            "UNASSIGNED", new Badge("Chưa gán tài xế", "Unassigned", Tone.WARNING),
            "WAITING_TO_DISPATCH", new Badge("Chờ xuất phát", "Waiting to dispatch", Tone.INFO),
            "DISPATCHED", new Badge("Đang giao", "Dispatched", Tone.POSITIVE),
            "COMPLETED", new Badge("Hoàn thành", "Completed", Tone.NEUTRAL));

    private static final String STATUS_ALTERNATIVES = String.join("|", ORDER_STATUS.keySet())
            + "|" + String.join("|", ROUTE_STAGE.keySet());
    private static final Pattern STATUS_CODE = Pattern.compile(
            "(?<space>[ \\t]*)\\(\\s*(?:\\*\\*|`)?(?<annotation>" + STATUS_ALTERNATIVES
            + ")(?:\\*\\*|`)?\\s*\\)|(?<![\\p{L}\\p{N}_-])(?<standalone>"
            + STATUS_ALTERNATIVES + ")(?![\\p{L}\\p{N}_-])");

    static String localizeStatusCodes(String answer, boolean english) {
        var matcher = STATUS_CODE.matcher(answer);
        return matcher.replaceAll(match -> {
            String annotation = matcher.group("annotation");
            String code = annotation != null ? annotation : matcher.group("standalone");
            var status = ROUTE_STAGE.getOrDefault(code, ORDER_STATUS.get(code));
            String label = english ? status.en() : status.vi();
            if (annotation == null) return Matcher.quoteReplacement(label);

            String before = answer.substring(0, match.start()).stripTrailing().replaceFirst("(?:\\*\\*|`)$", "");
            if (before.regionMatches(true, before.length() - label.length(), label, 0, label.length())) return "";
            return Matcher.quoteReplacement(matcher.group("space") + label);
        });
    }

    private final boolean english;
    private final boolean briefing;
    private final LocalDate todayVietnam = LocalDate.now(VIETNAM);

    AssistantBlockBuilder(boolean english, boolean briefing) {
        this.english = english;
        this.briefing = briefing;
    }

    List<AssistantBlock> build(List<ToolReading> readings, List<AssistantAttachment> attachments) {
        var routeIds = routeIdsByCode(readings);
        var routeCodes = routeCodesById(readings);
        List<AssistantBlock> blocks = new ArrayList<>();
        if (briefing) shiftOverview(readings).ifPresent(blocks::add);
        var searchFacts = factsOf(readings, ORDERS_SEARCH);
        var matches = orderMatches(searchFacts);
        routeList(readings).ifPresent(blocks::add);
        var coveredOrders = inspectedRoutes(readings, matches.keySet(), blocks);
        orders(searchFacts, matches, coveredOrders, attachments).ifPresent(blocks::add);
        weather(readings, routeIds, blocks);
        waitingOrders(readings, blocks);
        appointmentRisks(readings, routeCodes, blocks);
        routeHandoffs(readings, blocks);
        return List.copyOf(blocks);
    }

    // ---------------------------------------------------------------- orders & routes

    private static Map<String, Map<String, Object>> orderMatches(List<Map<String, Object>> searchFacts) {
        Map<String, Map<String, Object>> matches = new LinkedHashMap<>();
        for (var facts : searchFacts) {
            for (var order : maps(facts.get("orders"))) {
                String key = orderKey(order);
                if (!key.isBlank()) matches.putIfAbsent(key, order);
            }
        }
        return matches;
    }

    private Optional<AssistantBlock> orders(List<Map<String, Object>> searchFacts,
            Map<String, Map<String, Object>> matches, Set<String> coveredOrders, List<AssistantAttachment> attachments) {
        var entries = matches.entrySet().stream().filter(match -> !coveredOrders.contains(match.getKey()))
                .map(match -> orderEntry(match.getValue())).toList();
        if (entries.isEmpty()) return Optional.empty();

        boolean partiallyCovered = entries.size() != matches.size();
        long attachedOrders = attachments.stream().filter(item -> item.type() == AssistantAttachment.Type.ORDER).count();
        boolean comparing = (searchFacts.size() >= 2 || attachedOrders >= 2) && entries.size() >= 2;
        String title = comparing ? localized("So sánh đơn hàng", "Order comparison")
                : partiallyCovered ? localized("Đơn hàng khác", "Other orders") : localized("Đơn hàng", "Orders");
        long total = searchFacts.stream().mapToLong(facts -> longValue(facts.get("totalMatches"))).max().orElse(0);
        String subtitle = partiallyCovered ? null : shown(entries.size(), total, "đơn", "orders");
        return Optional.of(new OrderTimeline(title, subtitle, entries));
    }

    private TimelineEntry orderEntry(Map<String, Object> order) {
        String route = text(order, "routeCode");
        if (route.isBlank() && Boolean.FALSE.equals(order.get("routeAssigned"))) {
            route = localized("Chưa có tuyến", "No route assigned");
        }
        var details = new ArrayList<TimelineDetail>();
        addDetail(details, "Tuyến", "Route", plain(route));
        addDetail(details, "Kho lấy", "Pickup", plain(display(order.get("pickupLocation"))));
        addDetail(details, "Hạn giao", "Deliver by", dateTime(order.get("appointmentEnd")));
        addDetail(details, "Tài xế", "Driver", driverCell(Boolean.TRUE.equals(order.get("driverAssigned"))));
        return timelineEntry(order, null, false, details, uuid(order.get("planId")));
    }

    private Optional<AssistantBlock> routeList(List<ToolReading> readings) {
        Map<String, Map<String, Object>> byPlan = new LinkedHashMap<>();
        long total = 0;
        for (var facts : factsOf(readings, LIST_ROUTES)) {
            total = Math.max(total, longValue(facts.get("totalMatches")));
            for (var route : maps(facts.get("routes"))) {
                String key = !text(route, "planId").isBlank() ? text(route, "planId") : text(route, "routeCode");
                if (!key.isBlank()) byPlan.putIfAbsent(key, route);
            }
        }
        if (byPlan.isEmpty()) return Optional.empty();

        var rows = byPlan.values().stream().map(route -> {
            String code = display(route.get("routeCode"));
            UUID planId = uuid(route.get("planId"));
            Map<String, Cell> cells = new LinkedHashMap<>();
            cells.put("code", plain(code));
            cells.put("stage", badge(ROUTE_STAGE, text(route, "stage")));
            cells.put("stops", number(route.get("stopCount")));
            cells.put("driver", driverCell(Boolean.TRUE.equals(route.get("driverAssigned"))));
            return new Row("route-" + (planId == null ? code : planId), cells, routeFocus(planId, code));
        }).toList();

        var columns = List.of(
                column("code", "Mã tuyến", "Route", Align.LEFT, ColumnKind.CODE),
                column("stage", "Trạng thái", "Stage", Align.LEFT, ColumnKind.BADGE),
                column("stops", "Điểm giao", "Stops", Align.RIGHT, ColumnKind.NUMBER),
                column("driver", "Tài xế", "Driver", Align.LEFT, ColumnKind.BADGE));
        return Optional.of(new Table(Variant.DEFAULT, localized("Danh sách tuyến đường", "Routes"),
                shown(rows.size(), total, "tuyến", "routes"), columns, rows, focusFootnote()));
    }

    /**
     * Combines {@code dispatch_get_route} and {@code dispatch_get_selected_route} readings that include
     * {@code routeCode}. A single route renders a KPI overview and a stop timeline; 2+ distinct routes render a
     * side-by-side comparison table.
     */
    private Set<String> inspectedRoutes(List<ToolReading> readings, Set<String> matchedOrders,
            List<AssistantBlock> out) {
        Map<String, Map<String, Object>> distinct = new LinkedHashMap<>();
        for (var facts : factsOf(readings, GET_ROUTE)) {
            if (!facts.containsKey("routeCode")) continue;
            String key = !text(facts, "planId").isBlank() ? text(facts, "planId") : text(facts, "routeCode");
            distinct.putIfAbsent(key, facts);
        }
        for (var facts : factsOf(readings, GET_SELECTED_ROUTE)) {
            if (!facts.containsKey("routeCode")) continue;
            String key = !text(facts, "planId").isBlank() ? text(facts, "planId") : text(facts, "routeCode");
            distinct.putIfAbsent(key, facts);
        }
        if (distinct.isEmpty()) return Set.of();

        var routes = List.copyOf(distinct.values());
        if (routes.size() == 1) return singleRoute(routes.getFirst(), matchedOrders, out);

        routeComparison(routes, out);
        return Set.of();
    }

    private Set<String> singleRoute(Map<String, Object> route, Set<String> matchedOrders, List<AssistantBlock> out) {
        String code = display(route.get("routeCode"));
        UUID planId = uuid(route.get("planId"));
        out.add(routeKpis(route, code));

        var stopItems = maps(route.get("stops"));
        if (stopItems.isEmpty()) return Set.of();

        Set<String> covered = new LinkedHashSet<>();
        List<TimelineEntry> entries = new ArrayList<>(stopItems.size());
        for (int index = 0; index < stopItems.size(); index++) {
            var stop = stopItems.get(index);
            String key = orderKey(stop);
            covered.add(key);
            var details = new ArrayList<TimelineDetail>();
            addDetail(details, "ETA", "ETA", dateTime(stop.get("eta")));
            addDetail(details, "Hạn giao", "Deliver by", dateTime(stop.get("deadline")));
            entries.add(timelineEntry(stop, index + 1, matchedOrders.contains(key), details, planId));
        }

        long totalStops = longValue(first(route, "totalStops", "stopCount"));
        String subtitle = Boolean.TRUE.equals(route.get("truncated"))
                ? localized("Hiển thị " + entries.size() + "/" + totalStops + " điểm giao đầu tiên",
                        "Showing the first " + entries.size() + " of " + totalStops + " stops")
                : shown(entries.size(), totalStops, "điểm giao", "stops");
        out.add(new OrderTimeline(localized("Điểm giao tuyến ", "Stops on route ") + code, subtitle, entries));
        return covered;
    }

    private void routeComparison(List<Map<String, Object>> routes, List<AssistantBlock> out) {
        var rows = routes.stream().map(route -> {
            String code = display(route.get("routeCode"));
            UUID planId = uuid(route.get("planId"));
            Map<String, Cell> cells = new LinkedHashMap<>();
            cells.put("code", plain(code));
            cells.put("stage", badge(ROUTE_STAGE, text(route, "stage")));
            cells.put("stops", number(first(route, "totalStops", "stopCount")));
            cells.put("distance", number(route.get("distanceKm")));
            cells.put("duration", number(route.get("estimatedDurationMinutes")));
            return new Row("route-" + (planId == null ? code : planId), cells, routeFocus(planId, code));
        }).toList();

        var columns = List.of(
                column("code", "Mã tuyến", "Route", Align.LEFT, ColumnKind.CODE),
                column("stage", "Trạng thái", "Stage", Align.LEFT, ColumnKind.BADGE),
                column("stops", "Điểm giao", "Stops", Align.RIGHT, ColumnKind.NUMBER),
                column("distance", "Quãng đường (km)", "Distance (km)", Align.RIGHT, ColumnKind.NUMBER),
                column("duration", "Thời lượng (phút)", "Duration (min)", Align.RIGHT, ColumnKind.NUMBER));
        out.add(new Table(Variant.COMPARISON, localized("So sánh tuyến đường", "Route comparison"),
                localized(rows.size() + " tuyến", rows.size() + " routes"), columns, rows, focusFootnote()));
    }

    private KpiGrid routeKpis(Map<String, Object> route, String code) {
        var stage = ROUTE_STAGE.get(text(route, "stage"));
        String stopsText = numberText(first(route, "totalStops", "stopCount"));
        String distanceText = numberText(route.get("distanceKm"));
        String durationText = numberText(route.get("estimatedDurationMinutes"));

        List<Kpi> items = List.of(
                new Kpi(localized("Trạng thái", "Stage"), stage == null ? NONE : label(stage), null, null,
                        stage == null ? Tone.NEUTRAL : stage.tone()),
                new Kpi(localized("Điểm giao", "Stops"), stopsText,
                        NONE.equals(stopsText) ? null : localized("điểm", "stops"), null, Tone.NEUTRAL),
                new Kpi(localized("Quãng đường", "Distance"), distanceText,
                        NONE.equals(distanceText) ? null : "km", null, Tone.NEUTRAL),
                new Kpi(localized("Thời lượng", "Duration"), durationText,
                        NONE.equals(durationText) ? null : localized("phút", "min"), null, Tone.NEUTRAL));
        return new KpiGrid(localized("Tổng quan tuyến ", "Route overview — ") + code, items);
    }

    // ---------------------------------------------------------------- risks & backlog

    private void weather(List<ToolReading> readings, Map<String, UUID> routeIds, List<AssistantBlock> out) {
        for (var facts : factsOf(readings, AssistantTools.WEATHER_RISKS)) {
            var weather = map(facts.get("weather"));
            if (!weather.containsKey("affectedRoutes")) continue;

            long affectedRoutes = longValue(weather.get("affectedRoutes"));
            long affectedStops = longValue(weather.get("affectedStops"));
            long urgentStops = longValue(weather.get("urgentStops"));
            long unknownStops = longValue(weather.get("unknownStops"));

            if (!briefing) {
                out.add(new KpiGrid(localized("Rủi ro thời tiết", "Weather risk"), List.of(
                        new Kpi(localized("Tuyến ảnh hưởng", "Affected routes"), String.valueOf(affectedRoutes),
                                localized("tuyến", "routes"), null, affectedRoutes > 0 ? Tone.WARNING : Tone.NEUTRAL),
                        new Kpi(localized("Điểm giao gặp mưa", "Rain-affected stops"), String.valueOf(affectedStops),
                                localized("điểm", "stops"), null, affectedStops > 0 ? Tone.WARNING : Tone.NEUTRAL),
                        new Kpi(localized("Cần ưu tiên", "Urgent stops"), String.valueOf(urgentStops),
                                localized("điểm", "stops"), null, urgentStops > 0 ? Tone.CRITICAL : Tone.NEUTRAL),
                        new Kpi(localized("Chưa rõ dự báo", "Unknown forecast"), String.valueOf(unknownStops),
                                localized("điểm", "stops"), null, unknownStops > 0 ? Tone.WARNING : Tone.NEUTRAL))));
            }

            var routeExamples = maps(weather.get("routeExamples"));
            if (routeExamples.isEmpty()) continue;

            if (!briefing) {
                var affectedOrders = weatherOrders(routeExamples, routeIds);
                if (!affectedOrders.isEmpty()) {
                    out.add(new OrderTimeline(
                            localized("Điểm giao có nguy cơ gặp mưa", "Stops with rain risk"),
                            shown(affectedOrders.size(), affectedStops, "điểm giao", "stops"), affectedOrders));
                    continue;
                }
            }

            var routeRows = routeExamples.stream().map(route -> {
                String code = display(route.get("routeCode"));
                long urgent = longValue(route.get("urgentStops"));
                Map<String, Cell> cells = new LinkedHashMap<>();
                cells.put("code", plain(code));
                cells.put("affected", number(route.get("affectedStops")));
                cells.put("urgent", new Cell(String.valueOf(urgent), urgent > 0 ? Tone.CRITICAL : null, urgent));
                return new Row("weather-" + code, cells, routeFocus(routeIds.get(code), code));
            }).toList();

            var columns = List.of(
                    column("code", "Mã tuyến", "Route", Align.LEFT, ColumnKind.CODE),
                    column("affected", "Điểm gặp mưa", "Rain stops", Align.RIGHT, ColumnKind.NUMBER),
                    column("urgent", "Cần ưu tiên", "Urgent", Align.RIGHT, ColumnKind.NUMBER));
            out.add(new Table(Variant.DEFAULT, localized("Tuyến có nguy cơ mưa", "Routes with rain risk"),
                    shown(routeRows.size(), affectedRoutes, "tuyến", "routes"), columns, routeRows, focusFootnote()));
        }
    }

    private List<TimelineEntry> weatherOrders(List<Map<String, Object>> routeExamples, Map<String, UUID> routeIds) {
        List<TimelineEntry> entries = new ArrayList<>();
        for (var route : routeExamples) {
            String routeCode = display(route.get("routeCode"));
            UUID planId = routeIds.get(routeCode);
            for (var stop : maps(route.get("stopExamples"))) {
                long probability = longValue(first(stop, "rainProbability", "rain_probability"));
                Object bufferObj = first(stop, "bufferMinutes", "buffer_minutes");
                boolean urgent = Boolean.TRUE.equals(stop.get("urgent"));
                long buffer = longValue(bufferObj);
                Tone bufferTone = bufferObj == null ? null : buffer < 0 ? Tone.CRITICAL
                        : buffer <= TIGHT_BUFFER_MINUTES ? Tone.WARNING : null;

                var details = new ArrayList<TimelineDetail>();
                addDetail(details, "Tuyến", "Route", plain(routeCode));
                addDetail(details, "ETA", "ETA", dateTime(stop.get("eta")));
                addDetail(details, "Xác suất mưa", "Rain probability",
                        new Cell(probability + "%", urgent ? Tone.CRITICAL : Tone.WARNING, null));
                addDetail(details, "Đệm giờ hẹn", "Buffer", new Cell(
                        bufferObj == null ? localized("Linh hoạt", "Flexible") : buffer + localized(" phút", " min"),
                        bufferTone, null));
                entries.add(timelineEntry(stop, null, false, details, planId));
            }
        }
        return entries;
    }

    private void waitingOrders(List<ToolReading> readings, List<AssistantBlock> out) {
        for (var facts : factsOf(readings, AssistantTools.WAITING_ORDERS)) {
            if (!(facts.get("depotExamplesOldestFirst") instanceof List<?>)) continue;

            long waiting = longValue(facts.get("totalWaiting"));
            long totalDepots = longValue(facts.get("totalDepots"));
            if (!briefing) {
                out.add(new KpiGrid(localized("Đơn chờ điều phối", "Orders waiting for dispatch"), List.of(
                        new Kpi(localized("Đơn đang chờ", "Waiting"), String.valueOf(waiting),
                                localized("đơn", "orders"), null, waiting > 0 ? Tone.WARNING : Tone.NEUTRAL),
                        new Kpi(localized("Kho có đơn chờ", "Depots"), String.valueOf(totalDepots),
                                localized("kho", "depots"), null, Tone.NEUTRAL))));
            }

            var depots = maps(facts.get("depotExamplesOldestFirst"));
            if (depots.isEmpty()) continue;

            List<Row> rows = new ArrayList<>(depots.size());
            for (var depot : depots) {
                String name = display(first(depot, "depot_name", "depotName"));
                long oldest = longValue(first(depot, "oldest_minutes", "oldestMinutes"));
                Tone ageTone = oldest >= 24 * 60 ? Tone.CRITICAL : oldest >= 4 * 60 ? Tone.WARNING : null;
                Map<String, Cell> cells = new LinkedHashMap<>();
                cells.put("depot", plain(name));
                cells.put("waiting", number(depot.get("waiting")));
                cells.put("oldest", new Cell(age(oldest), ageTone, oldest));
                rows.add(new Row("depot-" + rows.size(), cells, null));
            }
            var columns = List.of(
                    column("depot", "Kho", "Depot", Align.LEFT, ColumnKind.TEXT),
                    column("waiting", "Đơn chờ", "Waiting", Align.RIGHT, ColumnKind.NUMBER),
                    column("oldest", "Chờ lâu nhất", "Oldest wait", Align.RIGHT, ColumnKind.NUMBER));
            out.add(new Table(Variant.DEFAULT, localized("Đơn chờ theo kho", "Waiting orders by depot"),
                    shown(rows.size(), totalDepots, "kho", "depots"), columns, rows, null));
        }
    }

    private void appointmentRisks(List<ToolReading> readings, Map<UUID, String> routeCodes, List<AssistantBlock> out) {
        for (var facts : factsOf(readings, AssistantTools.APPOINTMENT_RISKS)) {
            if (!(facts.get("examplesLeastBufferFirst") instanceof List<?>)) continue;

            long late = longValue(facts.get("forecastLate"));
            long tight = longValue(facts.get("tightBuffer"));
            if (!briefing) {
                out.add(new KpiGrid(localized("Rủi ro khung giờ hẹn", "Appointment window risk"), List.of(
                        new Kpi(localized("Dự kiến trễ hẹn", "Forecast late"), String.valueOf(late),
                                localized("đơn", "orders"), null, late > 0 ? Tone.CRITICAL : Tone.NEUTRAL),
                        new Kpi(localized("Sát giờ hẹn", "Tight buffer"), String.valueOf(tight),
                                localized("đơn", "orders"), "≤ " + TIGHT_BUFFER_MINUTES + localized(" phút", " min"),
                                tight > 0 ? Tone.WARNING : Tone.NEUTRAL),
                        new Kpi(localized("Đã có ETA", "Measured"), numberText(facts.get("measured")),
                                localized("đơn", "orders"), null, Tone.NEUTRAL),
                        new Kpi(localized("Chưa có ETA", "No ETA"), numberText(facts.get("withoutEta")),
                                localized("đơn", "orders"), null, Tone.NEUTRAL))));
            }

            var examples = maps(facts.get("examplesLeastBufferFirst"));
            if (examples.isEmpty()) continue;

            List<TimelineEntry> entries = new ArrayList<>(examples.size());
            for (var item : examples) {
                UUID planId = uuid(item.get("planId"));
                String routeCode = planId == null ? null : routeCodes.get(planId);
                Object bufferObj = item.get("bufferMinutes");
                long minutes = longValue(bufferObj);
                Tone bufferTone = bufferObj == null ? null : minutes < 0 ? Tone.CRITICAL
                        : minutes <= TIGHT_BUFFER_MINUTES ? Tone.WARNING : null;

                var details = new ArrayList<TimelineDetail>();
                addDetail(details, "Tuyến", "Route", plain(display(routeCode)));
                addDetail(details, "ETA", "ETA", dateTime(item.get("eta")));
                addDetail(details, "Hạn giao", "Deliver by", dateTime(item.get("deadline")));
                addDetail(details, "Đệm giờ hẹn", "Buffer", new Cell(
                        bufferObj == null ? NONE : minutes + localized(" phút", " min"), bufferTone, null));
                entries.add(timelineEntry(item, null, false, details, planId));
            }

            out.add(new OrderTimeline(
                    localized("Đơn có nguy cơ trễ hẹn cao nhất", "Orders closest to appointment deadline"),
                    null, entries));
        }
    }

    private void routeHandoffs(List<ToolReading> readings, List<AssistantBlock> out) {
        if (briefing) return;
        for (var facts : factsOf(readings, AssistantTools.ROUTE_HANDOFFS)) {
            if (!(facts.get("stageCounts") instanceof Map<?, ?> raw) || raw.isEmpty()) continue;
            var counts = map(raw);
            List<Kpi> items = new ArrayList<>();
            for (var stage : List.of("UNASSIGNED", "WAITING_TO_DISPATCH", "DISPATCHED")) {
                long count = longValue(counts.get(stage));
                var badge = ROUTE_STAGE.get(stage);
                items.add(new Kpi(label(badge), String.valueOf(count), localized("tuyến", "routes"), null,
                        count > 0 && badge.tone() == Tone.WARNING ? Tone.WARNING : Tone.NEUTRAL));
            }
            out.add(new KpiGrid(localized("Tuyến đang mở theo giai đoạn", "Active routes by stage"), items));
        }
    }

    /** Unified headline KPIs for {@code shift_briefing}. */
    private Optional<AssistantBlock> shiftOverview(List<ToolReading> readings) {
        List<Kpi> items = new ArrayList<>();
        for (var facts : factsOf(readings, AssistantTools.WAITING_ORDERS)) {
            if (!facts.containsKey("totalWaiting")) continue;
            long waiting = longValue(facts.get("totalWaiting"));
            long depots = longValue(facts.get("totalDepots"));
            items.add(new Kpi(localized("Đơn chờ điều phối", "Orders waiting"), String.valueOf(waiting),
                    localized("đơn", "orders"), localized(depots + " kho", depots + " depots"),
                    waiting > 0 ? Tone.WARNING : Tone.NEUTRAL));
        }
        for (var facts : factsOf(readings, AssistantTools.APPOINTMENT_RISKS)) {
            if (!facts.containsKey("forecastLate")) continue;
            long late = longValue(facts.get("forecastLate"));
            long tight = longValue(facts.get("tightBuffer"));
            items.add(new Kpi(localized("Dự kiến trễ hẹn", "Forecast late"), String.valueOf(late),
                    localized("đơn", "orders"),
                    localized(tight + " đơn sát giờ hẹn", tight + " with tight buffer"),
                    late > 0 ? Tone.CRITICAL : tight > 0 ? Tone.WARNING : Tone.NEUTRAL));
        }
        for (var facts : factsOf(readings, AssistantTools.WEATHER_RISKS)) {
            var weather = map(facts.get("weather"));
            if (!weather.containsKey("affectedRoutes")) continue;
            long routes = longValue(weather.get("affectedRoutes"));
            long urgent = longValue(weather.get("urgentStops"));
            items.add(new Kpi(localized("Tuyến có nguy cơ mưa", "Rain-affected routes"), String.valueOf(routes),
                    localized("tuyến", "routes"),
                    localized(urgent + " điểm cần ưu tiên", urgent + " urgent stops"),
                    urgent > 0 ? Tone.CRITICAL : routes > 0 ? Tone.WARNING : Tone.NEUTRAL));
        }
        for (var facts : factsOf(readings, AssistantTools.ROUTE_HANDOFFS)) {
            if (!(facts.get("stageCounts") instanceof Map<?, ?> raw) || raw.isEmpty()) continue;
            var counts = map(raw);
            long waitingDispatch = longValue(counts.get("WAITING_TO_DISPATCH"));
            long dispatched = longValue(counts.get("DISPATCHED"));
            items.add(new Kpi(localized("Tuyến chờ xuất phát", "Awaiting dispatch"), String.valueOf(waitingDispatch),
                    localized("tuyến", "routes"),
                    localized(dispatched + " đang giao", dispatched + " dispatched"),
                    waitingDispatch > 0 ? Tone.WARNING : Tone.NEUTRAL));
        }
        return items.isEmpty() ? Optional.empty()
                : Optional.of(new KpiGrid(localized("Tổng quan ca trực", "Shift overview"), items));
    }

    // ---------------------------------------------------------------- formatting helpers

    private Column column(String key, String vi, String en, Align align, ColumnKind kind) {
        return new Column(key, localized(vi, en), align, kind);
    }

    private static Cell plain(String text) {
        return new Cell(text, null, null);
    }

    private void addDetail(List<TimelineDetail> details, String vi, String en, Cell cell) {
        if (!cell.text().isBlank() && !NONE.equals(cell.text())) {
            details.add(new TimelineDetail(localized(vi, en), cell.text(), cell.tone()));
        }
    }

    private TimelineEntry timelineEntry(Map<String, Object> order, Integer sequence, boolean highlighted,
            List<TimelineDetail> details, UUID planId) {
        String code = display(first(order, "orderCode", "order_code"));
        String status = text(order, "status");
        UUID id = uuid(first(order, "orderId", "order_id"));
        var focus = id != null || !NONE.equals(code) ? new FocusTarget(EntityType.ORDER, id, code, planId) : null;
        return new TimelineEntry(code, sequence, highlighted,
                status.isBlank() ? null : badge(ORDER_STATUS, status), details, focus);
    }

    private Cell badge(Map<String, Badge> badges, String value) {
        var badge = badges.get(value);
        return badge == null ? plain(display(value)) : new Cell(label(badge), badge.tone(), null);
    }

    private Cell driverCell(boolean assigned) {
        return assigned ? new Cell(localized("Đã gán", "Assigned"), Tone.POSITIVE, null)
                : new Cell(localized("Chưa gán", "Unassigned"), Tone.NEUTRAL, null);
    }

    private static Cell number(Object value) {
        return new Cell(numberText(value), null, numeric(value));
    }

    /** Formats timestamps in {@code Asia/Ho_Chi_Minh} ({@code HH:mm} today, else {@code HH:mm dd/MM}). */
    private Cell dateTime(Object value) {
        if (value == null) return plain(NONE);
        ZonedDateTime vietnamTime = parseVietnamTime(value);
        if (vietnamTime == null) {
            String raw = value.toString().strip();
            return raw.isEmpty() ? plain(NONE) : plain(clip(raw));
        }
        String formatted = vietnamTime.toLocalDate().equals(todayVietnam)
                ? vietnamTime.format(TIME_ONLY)
                : vietnamTime.format(TIME_AND_DATE);
        return new Cell(formatted, null, vietnamTime.toOffsetDateTime().toString());
    }

    private static ZonedDateTime parseVietnamTime(Object value) {
        if (value instanceof Instant instant) return instant.atZone(VIETNAM);
        if (value instanceof OffsetDateTime odt) return odt.atZoneSameInstant(VIETNAM);
        if (value instanceof Number epochSeconds) {
            long millis = Math.round(epochSeconds.doubleValue() * 1000);
            return Instant.ofEpochMilli(millis).atZone(VIETNAM);
        }
        String raw = value.toString().strip();
        if (raw.isEmpty()) return null;
        try {
            return OffsetDateTime.parse(raw).atZoneSameInstant(VIETNAM);
        } catch (DateTimeParseException ignored) {
            try {
                return Instant.parse(raw).atZone(VIETNAM);
            } catch (DateTimeParseException notIso) {
                return null;
            }
        }
    }

    private String label(Badge badge) {
        return english ? badge.en() : badge.vi();
    }

    private String localized(String vi, String en) {
        return english ? en : vi;
    }

    private String focusFootnote() {
        return localized("Nhấn vào dòng để định vị trên bản đồ.", "Click a row to locate on the map.");
    }

    private String shown(int shown, long total, String viUnit, String enUnit) {
        long shownTotal = Math.max(total, shown);
        return localized("Hiển thị " + shown + "/" + shownTotal + " " + viUnit,
                "Showing " + shown + " of " + shownTotal + " " + enUnit);
    }

    private String age(long minutes) {
        long days = minutes / (24 * 60);
        long hours = minutes % (24 * 60) / 60;
        long mins = minutes % 60;
        if (days > 0) return english ? days + " d " + hours + " h" : days + " ngày " + hours + " giờ";
        if (hours > 0) return english ? hours + " h " + mins + " min" : hours + " giờ " + mins + " phút";
        return english ? mins + " min" : mins + " phút";
    }

    private static FocusTarget routeFocus(UUID planId, String code) {
        return new FocusTarget(EntityType.ROUTE, planId, code, planId);
    }

    // ---------------------------------------------------------------- tolerant fact readers

    private static List<Map<String, Object>> factsOf(List<ToolReading> readings, String tool) {
        return readings.stream().filter(reading -> tool.equals(reading.name()))
                .map(reading -> reading.result().facts()).filter(facts -> facts != null).toList();
    }

    private static Map<String, UUID> routeIdsByCode(List<ToolReading> readings) {
        Map<String, UUID> ids = new LinkedHashMap<>();
        readings.forEach(reading -> reading.result().routes().forEach(route -> {
            if (route.planId() != null && route.label() != null) ids.putIfAbsent(route.label(), route.planId());
        }));
        return ids;
    }

    private static Map<UUID, String> routeCodesById(List<ToolReading> readings) {
        Map<UUID, String> codes = new LinkedHashMap<>();
        readings.forEach(reading -> reading.result().routes().forEach(route -> {
            if (route.planId() != null && route.label() != null) codes.putIfAbsent(route.planId(), route.label());
        }));
        return codes;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    private static List<Map<String, Object>> maps(Object value) {
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Map.class::isInstance).map(AssistantBlockBuilder::map).toList();
    }

    private static Object first(Map<String, Object> source, String... keys) {
        for (String key : keys) if (source.get(key) != null) return source.get(key);
        return null;
    }

    private static String text(Map<String, Object> source, String key) {
        return source.get(key) == null ? "" : source.get(key).toString();
    }

    private static String orderKey(Map<String, Object> order) {
        String code = text(order, "orderCode");
        return code.isBlank() ? text(order, "orderId") : code;
    }

    private static String display(Object value) {
        return value == null || value.toString().isBlank() ? NONE : clip(value.toString());
    }

    private static String clip(String value) {
        return value.length() <= MAX_TEXT_LENGTH ? value : value.substring(0, MAX_TEXT_LENGTH - 1) + "…";
    }

    private static UUID uuid(Object value) {
        try {
            return value == null ? null : UUID.fromString(value.toString());
        } catch (IllegalArgumentException notUuid) {
            return null;
        }
    }

    private static Number numeric(Object value) {
        if (value instanceof Number number) return number;
        if (value == null) return null;
        try {
            return new BigDecimal(value.toString().trim());
        } catch (NumberFormatException notNumeric) {
            return null;
        }
    }

    private static long longValue(Object value) {
        var number = numeric(value);
        return number == null ? 0 : number.longValue();
    }

    private static String numberText(Object value) {
        var number = numeric(value);
        if (number == null) return NONE;
        try {
            var decimal = new BigDecimal(number.toString());
            return decimal.stripTrailingZeros().scale() <= 0 ? String.valueOf(decimal.longValue())
                    : String.format(Locale.ROOT, "%.1f", decimal);
        } catch (NumberFormatException notFinite) {
            return NONE;
        }
    }
}
