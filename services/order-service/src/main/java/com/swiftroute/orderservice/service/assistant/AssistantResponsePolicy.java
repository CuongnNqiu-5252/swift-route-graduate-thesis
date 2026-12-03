package com.swiftroute.orderservice.service.assistant;

import java.util.List;
import java.util.Locale;

/** Checks the entire answer before text or actions reach the chat. */
final class AssistantResponsePolicy {
    private static final List<String> RESTRICTED_TEXT = List.of(
            "```", "~~~", "create table", "alter table", "drop table", "create schema",
            "primary key", "foreign key", "database schema", "database design",
            "cấu trúc cơ sở dữ liệu", "thiết kế cơ sở dữ liệu", "thiết kế dữ liệu", "khóa chính", "khóa ngoại");

    private AssistantResponsePolicy() {}

    static boolean permits(String answer) {
        if (answer.length() > 16_000) return false;
        String text = answer.toLowerCase(Locale.ROOT).replaceAll("\\s+", " ")
                .replace("&lt;", "<").replace("&#60;", "<").replace("&#x3c;", "<");
        if (RESTRICTED_TEXT.stream().anyMatch(text::contains)) return false;
        for (int index = text.indexOf('<'); index >= 0 && index + 1 < text.length(); index = text.indexOf('<', index + 1)) {
            char next = text.charAt(index + 1);
            if (next == '!' || next == '/' || next == '?' || (next >= 'a' && next <= 'z')) return false;
        }
        return true;
    }
}
