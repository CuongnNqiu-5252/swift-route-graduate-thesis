package com.swiftroute.orderservice.service.tracking;

import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Element;
import org.jsoup.nodes.TextNode;
import org.jsoup.safety.Cleaner;
import org.jsoup.safety.Safelist;
import org.springframework.stereotype.Component;

@Component
public class TrackingEmailTemplateRenderer {

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([A-Z_]+)\\}");
    private static final Set<String> VARIABLES = TrackingEmailVariable.examples().keySet();
    private static final Cleaner CLEANER = new Cleaner(Safelist.none()
            .addTags("p", "br", "strong", "b", "em", "i", "s", "strike", "del", "u",
                    "ul", "ol", "li", "blockquote", "h2", "h3", "hr", "a", "span",
                    "table", "thead", "tbody", "tfoot", "tr", "th", "td")
            .addAttributes("th", "colspan", "rowspan")
            .addAttributes("td", "colspan", "rowspan")
            .addAttributes("ol", "start")
            .addAttributes("span", "data-variable")
            .addAttributes("a", "href")
            .addProtocols("a", "href", "https", "http", "mailto"));

    public String renderSubject(String template, Map<String, String> values) {
        String result = PLACEHOLDER.matcher(template == null ? "" : template)
                .replaceAll(match -> Matcher.quoteReplacement(
                        values.getOrDefault(match.group(1), match.group())));
        return result.replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]+", " ").trim();
    }

    public String normalizeBody(String template) {
        return normalizedBody(template).html();
    }

    public boolean includesTrackingLink(String template) {
        return normalizedBody(template).selectFirst("span[data-variable=PUBLIC_TRACKING]") != null;
    }

    public String renderBody(String template, Map<String, String> values) {
        Element body = normalizedBody(template);
        for (Element chip : body.select("span[data-variable]")) {
            String key = chip.attr("data-variable");
            String value = values.getOrDefault(key, "");
            if ("PUBLIC_TRACKING".equals(key) && isTrackingUrl(value)) {
                chip.replaceWith(new Element("a").attr("href", value).text(value));
            } else {
                chip.replaceWith(new TextNode(value));
            }
        }
        body.select("table").attr("style", "border-collapse:collapse;width:100%;max-width:100%");
        body.select("td, th").attr("style", "border:1px solid #cbd5e1;padding:8px 10px;vertical-align:top;text-align:left");
        body.select("th").forEach(cell -> cell.attr("style", cell.attr("style") + ";background:#f1f5f9;font-weight:bold"));
        return body.html();
    }

    private static Element normalizedBody(String template) {
        var doc = CLEANER.clean(Jsoup.parseBodyFragment(template == null ? "" : template));
        doc.outputSettings().prettyPrint(false);
        Element body = doc.body();
        for (Element cell : body.select("th[colspan], th[rowspan], td[colspan], td[rowspan]")) {
            for (String attribute : List.of("colspan", "rowspan")) {
                if (cell.hasAttr(attribute) && !cell.attr(attribute).matches("[1-9][0-9]?")) {
                    cell.removeAttr(attribute);
                }
            }
        }
        for (Element chip : body.select("span[data-variable]")) {
            String key = chip.attr("data-variable");
            if (VARIABLES.contains(key)) {
                chip.text(key);
            } else {
                chip.removeAttr("data-variable");
            }
        }

        for (Element element : body.getAllElements()) {
            if (!element.hasAttr("data-variable")) {
                for (TextNode node : element.textNodes()) {
                    Matcher matcher = PLACEHOLDER.matcher(node.getWholeText());
                    int start = 0;
                    while (matcher.find()) {
                        String key = matcher.group(1);
                        if (!VARIABLES.contains(key)) continue;
                        node.before(new TextNode(node.getWholeText().substring(start, matcher.start())));
                        node.before(new Element("span").attr("data-variable", key).text(key));
                        start = matcher.end();
                    }
                    if (start > 0) {
                        node.text(node.getWholeText().substring(start));
                    }
                }
            }
        }
        body.select("a:has(span[data-variable=PUBLIC_TRACKING])").forEach(Element::unwrap);
        return body;
    }

    private static boolean isTrackingUrl(String value) {
        try {
            URI url = URI.create(value);
            return url.getHost() != null && url.getUserInfo() == null
                    && ("https".equalsIgnoreCase(url.getScheme()) || "http".equalsIgnoreCase(url.getScheme()));
        } catch (IllegalArgumentException invalidUrl) {
            return false;
        }
    }
}
