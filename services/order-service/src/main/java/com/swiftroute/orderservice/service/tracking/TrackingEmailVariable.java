package com.swiftroute.orderservice.service.tracking;

import java.text.NumberFormat;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAccessor;
import java.util.Arrays;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiFunction;
import java.util.stream.Collectors;

import com.swiftroute.orderservice.entity.Order;

public enum TrackingEmailVariable {
    CONTACT_NAME("Nguyễn Minh An", (order, url) -> order.getRecipientName()),
    ORDER_KEY("SR-1042", (order, url) -> orderKey(order)),
    PUBLIC_TRACKING("https://example.com/track/SR-1042", (order, url) -> url),
    BUSINESS_NAME("Cửa hàng An Bình", (order, url) -> Objects.toString(order.getTenant().getBusinessName(), "SwiftRoute")),
    CONTACT_PHONE("0901234567", (order, url) -> order.getRecipientPhone()),
    DELIVERY_ADDRESS("24 Nguyễn Trãi, Cần Thơ", (order, url) -> order.getDeliveryAddress()),
    SENDER_NAME("Trần Minh Hà", (order, url) -> order.getSenderName()),
    PICKUP_ADDRESS("10 Hòa Bình, Cần Thơ", (order, url) -> order.getPickupAddress()),
    ORDER_CREATED_AT("08:30 29/11/2026", (order, url) -> formatTime(order.getCreatedAt())),
    DELIVERY_WINDOW("14:00 29/11/2026 – 16:00 29/11/2026", (order, url) -> deliveryWindow(order)),
    WEIGHT("1,5 kg", (order, url) -> formatWeight(order));

    private static final Locale VIETNAMESE = Locale.of("vi", "VN");
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("HH:mm dd/MM/yyyy", VIETNAMESE)
            .withZone(ZoneId.of("Asia/Ho_Chi_Minh"));
    private static final Map<String, String> EXAMPLES = Arrays.stream(values())
            .collect(Collectors.toUnmodifiableMap(TrackingEmailVariable::name, variable -> variable.example));

    private final String example;
    private final BiFunction<Order, String, String> fromOrder;

    TrackingEmailVariable(String example, BiFunction<Order, String, String> fromOrder) {
        this.example = example;
        this.fromOrder = fromOrder;
    }

    public static Map<String, String> examples() {
        return EXAMPLES;
    }

    public static Map<String, String> valuesFor(Order order, String trackingUrl) {
        return Arrays.stream(values()).collect(Collectors.toUnmodifiableMap(TrackingEmailVariable::name,
                variable -> Objects.toString(variable.fromOrder.apply(order, trackingUrl), "")));
    }

    private static String orderKey(Order order) {
        String code = order.getExternalOrderCode();
        return code == null || code.isBlank()
                ? "#" + order.getId().toString().substring(0, 8).toUpperCase(Locale.ROOT)
                : code.trim();
    }

    private static String deliveryWindow(Order order) {
        String start = formatTime(order.getTimeWindowStart());
        String end = formatTime(order.getTimeWindowEnd());
        if (start.isEmpty()) return end;
        return end.isEmpty() ? start : start + " – " + end;
    }

    private static String formatTime(TemporalAccessor value) {
        return value == null ? "" : DATE_TIME.format(value);
    }

    private static String formatWeight(Order order) {
        return order.getWeightKg() == null ? ""
                : NumberFormat.getNumberInstance(VIETNAMESE).format(order.getWeightKg()) + " kg";
    }
}
