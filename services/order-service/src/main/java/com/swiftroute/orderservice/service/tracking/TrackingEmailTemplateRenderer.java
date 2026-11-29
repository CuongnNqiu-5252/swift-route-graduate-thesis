package com.swiftroute.orderservice.service.tracking;

import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

@Component
public class TrackingEmailTemplateRenderer {

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([A-Z_]+)\\}");

    public String render(
            String template,
            Map<String, String> variables,
            boolean html) {
        if (template == null) {
            return "";
        }

        return PLACEHOLDER.matcher(template)
                .replaceAll(match -> {
                    String value = variables.getOrDefault(
                            match.group(1),
                            match.group());

                    if (value == null) {
                        value = "";
                    }

                    if (html) {
                        value = HtmlUtils.htmlEscape(value);
                    }

                    return java.util.regex.Matcher.quoteReplacement(value);
                });
    }
}
