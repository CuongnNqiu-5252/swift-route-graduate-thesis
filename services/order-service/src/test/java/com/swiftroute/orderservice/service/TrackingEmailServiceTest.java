package com.swiftroute.orderservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

import org.jsoup.Jsoup;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import com.swiftroute.orderservice.dto.event.TrackingEmailRequestedEvent;
import com.swiftroute.orderservice.dto.request.TenantTrackingConfigRequest;
import com.swiftroute.orderservice.entity.Order;
import com.swiftroute.orderservice.entity.OrderTrackingLink;
import com.swiftroute.orderservice.entity.OutboxEvent;
import com.swiftroute.orderservice.entity.Tenant;
import com.swiftroute.orderservice.entity.TenantTrackingConfig;
import com.swiftroute.orderservice.entity.CustomFieldType;
import com.swiftroute.orderservice.entity.TenantCustomField;
import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.repository.OutboxEventRepository;
import com.swiftroute.orderservice.repository.OrderRepository;
import com.swiftroute.orderservice.repository.OrderTrackingLinkRepository;
import com.swiftroute.orderservice.repository.TenantTrackingConfigRepository;
import com.swiftroute.orderservice.service.tracking.TrackingEmailTemplateRenderer;

class TrackingEmailServiceTest {
    private final TenantTrackingConfigRepository configs = mock(TenantTrackingConfigRepository.class);
    private final OrderTrackingLinkService links = mock(OrderTrackingLinkService.class);
    private final OutboxEventRepository outbox = mock(OutboxEventRepository.class);
    private final TrackingEmailTemplateRenderer renderer = new TrackingEmailTemplateRenderer();
    private final TenantTrackingConfigService configService = new TenantTrackingConfigService(configs, renderer);
    private final TrackingEmailService emailService = new TrackingEmailService(configService, links, renderer, outbox);
    private final Tenant tenant = Tenant.builder().id(UUID.randomUUID()).businessName("An & Bình").build();

    @Test
    void trackingEmailUsesOnlyThatTenantsTemplateAndActualRecipient() {
        var trigger = TrackingEmailTrigger.ON_DISPATCH;
        Order order = Order.builder().id(UUID.randomUUID()).tenant(tenant).recipientName("An <b>")
                .externalOrderCode("SR-17").recipientEmail(" an@example.com ")
                .deliveryAddress("24 Nguyễn Trãi & hẻm 2").weightKg(1.5).build();
        when(configs.findById(tenant.getId())).thenReturn(Optional.of(TenantTrackingConfig.builder()
                .discloseEta(true).emailTrigger(trigger)
                .emailSenderName("Cửa hàng An Bình").emailSubject("Đơn {ORDER_KEY}\r\nđã đi giao")
                .emailBody("""
                        <p>Chào <span data-variable="CONTACT_NAME">Ignore me</span></p>
                        <p>{BUSINESS_NAME} <a href="https://invalid.example">{PUBLIC_TRACKING}</a></p>
                        <table style="display:none" onclick="unsafe()">
                          <tr><th>Địa chỉ</th><td><span data-variable="DELIVERY_ADDRESS">Address</span></td></tr>
                          <tr><th>Khối lượng</th><td colspan="2">{WEIGHT}</td></tr>
                        </table>
                        <img src="https://invalid.example/pixel"><script>unsafe()</script>
                        """).build()));
        var link = OrderTrackingLink.builder().build();
        when(links.findOrCreateActiveLink(tenant.getId(), order.getId())).thenReturn(Optional.of(link));
        when(links.generateTrackingUrl(link)).thenReturn("https://swift.example/track/signed-token");

        emailService.enqueueTrackingEmail(order, TrackingEmailTrigger.NONE);
        emailService.enqueueTrackingEmail(Order.builder().tenant(tenant).build(), trigger);
        emailService.enqueueTrackingEmail(Order.builder().tenant(tenant).recipientEmail(" ").build(), trigger);
        verifyNoInteractions(links, outbox);
        when(outbox.existsByAggregateIdAndEventType(order.getId(), RecipientDeliveryEvents.TRACKING_EMAIL_REQUESTED))
                .thenReturn(false, true);
        emailService.enqueueTrackingEmail(order, trigger);
        emailService.enqueueTrackingEmail(order, trigger);

        var saved = ArgumentCaptor.forClass(OutboxEvent.class);
        verify(outbox).save(saved.capture());
        var event = (TrackingEmailRequestedEvent) saved.getValue().getPayload();
        assertThat(saved.getValue().getEventType()).isEqualTo("order.tracking_email_requested.v1");
        assertThat(event.tenantId()).isEqualTo(tenant.getId());
        assertThat(event.recipientEmail()).isEqualTo("an@example.com");
        assertThat(event.senderName()).isEqualTo("Cửa hàng An Bình");
        assertThat(event.subject()).isEqualTo("Đơn SR-17 đã đi giao");
        assertThat(event.body()).contains("An &lt;b&gt;", "An &amp; Bình")
                .doesNotContain("invalid.example", "unsafe()", "data-variable", "display:none");
        var table = Jsoup.parseBodyFragment(event.body()).selectFirst("table");
        assertThat(table.select("th").eachText()).containsExactly("Địa chỉ", "Khối lượng");
        assertThat(table.select("td").eachText()).containsExactly("24 Nguyễn Trãi & hẻm 2", "1,5 kg");
        assertThat(table.select("td[colspan=2]")).hasSize(1);
        assertThat(Jsoup.parseBodyFragment(event.body()).select("a").eachAttr("href"))
                .containsExactly("https://swift.example/track/signed-token");
    }

    @Test
    void selectedImageFieldBecomesClickableImagesInTheQueuedHtml() {
        var field = new TenantCustomField();
        field.setId(UUID.randomUUID());
        field.setLabel("Ảnh kiện hàng");
        field.setFieldType(CustomFieldType.IMAGE);
        String variable = "CUSTOM_FIELD_" + field.getId().toString().replace("-", "").toUpperCase(Locale.ROOT);
        var urls = List.of("https://res.cloudinary.com/demo/image/upload/first.jpg",
                "https://res.cloudinary.com/demo/image/upload/second.png");
        var fieldService = mock(TenantCustomFieldService.class);
        ReflectionTestUtils.setField(emailService, "customFields", fieldService);
        when(fieldService.list(tenant.getId())).thenReturn(List.of(field));
        var order = Order.builder().id(UUID.randomUUID()).tenant(tenant).recipientEmail("an@example.com")
                .customFields(Map.of(field.getId().toString(), List.of(urls.getFirst(), "javascript:unsafe()", urls.getLast())))
                .build();
        var trigger = TrackingEmailTrigger.ON_DISPATCH;
        when(configs.findById(tenant.getId())).thenReturn(Optional.of(TenantTrackingConfig.builder()
                .discloseEta(true).emailTrigger(trigger).emailSubject("Theo dõi đơn hàng")
                .emailBody("<p>{PUBLIC_TRACKING}</p><p><a href='https://template.example'>{" + variable
                        + "}</a></p><img src='https://template.example/untrusted.png'>").build()));
        var link = OrderTrackingLink.builder().build();
        when(links.findOrCreateActiveLink(tenant.getId(), order.getId())).thenReturn(Optional.of(link));
        when(links.generateTrackingUrl(link)).thenReturn("https://swift.example/track/signed-token");

        emailService.enqueueTrackingEmail(order, trigger);

        var saved = ArgumentCaptor.forClass(OutboxEvent.class);
        verify(outbox).save(saved.capture());
        var event = (TrackingEmailRequestedEvent) saved.getValue().getPayload();
        var html = Jsoup.parseBodyFragment(event.body());
        assertThat(html.select("a > img").eachAttr("src")).containsExactlyElementsOf(urls);
        assertThat(html.select("img").eachAttr("alt")).containsExactly("Ảnh kiện hàng 1", "Ảnh kiện hàng 2");
        assertThat(html.select("a:has(img)").eachAttr("href")).containsExactlyElementsOf(urls);
        assertThat(html.body().text()).doesNotContain(urls.getFirst(), urls.getLast());
        assertThat(event.body()).doesNotContain("javascript:", "template.example");
    }

    @Test
    void previewsOrderVariablesInsideTablesWithoutKeepingTemplateStyles() {
        var request = new TenantTrackingConfigRequest(true, TrackingEmailTrigger.ON_DISPATCH, "", "Đơn {ORDER_KEY}",
                "<table><tr><td rowspan='9000' style='display:none'>{CONTACT_PHONE}</td>"
                        + "<td><span data-variable='DELIVERY_WINDOW'>Window</span></td></tr></table>");

        var preview = configService.preview(request);

        assertThat(preview.subject()).isEqualTo("Đơn SR-1042");
        assertThat(preview.body()).contains("0901234567", "14:00 29/11/2026", "border-collapse", "<table")
                .doesNotContain("rowspan", "display:none", "data-variable");
    }

    @Test
    void disabledTenantsAndMissingRecipientsDoNotCreateLinksOrEvents() {
        Order order = Order.builder().tenant(tenant).build();
        emailService.enqueueTrackingEmail(order, TrackingEmailTrigger.ON_DISPATCH);
        verifyNoInteractions(configs);

        order.setRecipientEmail("an@example.com");
        when(configs.findById(tenant.getId())).thenReturn(Optional.empty());
        emailService.enqueueTrackingEmail(order, TrackingEmailTrigger.ON_DISPATCH);
        verifyNoInteractions(links, outbox);
    }

    @Test
    void configurationUpsertsWithinTenantAndRetainsOnlySupportedVariableNodes() {
        var request = new TenantTrackingConfigRequest(false, TrackingEmailTrigger.ON_DISPATCH, "An Bình", "Đơn {ORDER_KEY}",
                """
                <p onclick="ignored()">Theo dõi {PUBLIC_TRACKING}
                <span data-variable="PRIVATE_VALUE">Unknown label</span></p>
                """);
        var saved = configService.updateConfig(tenant.getId(), request);

        assertThat(saved.getEmailBody()).contains("data-variable=\"PUBLIC_TRACKING\"")
                .doesNotContain("PRIVATE_VALUE", "onclick");
        verify(configs).upsert(tenant.getId(), false, "ON_DISPATCH", "An Bình", "Đơn {ORDER_KEY}", saved.getEmailBody());

        assertThatThrownBy(() -> configService.updateConfig(tenant.getId(),
                new TenantTrackingConfigRequest(true, TrackingEmailTrigger.ON_DISPATCH, "", "Hello", "<p>No link</p>")))
                .isInstanceOf(AppException.class);
    }

    @Test
    void firstRunProvidesATemplateAndKeepsSendingDisabled() {
        when(configs.findById(any())).thenReturn(Optional.empty());
        var initial = configService.getConfig(tenant.getId());
        assertThat(initial.getEmailTrigger()).isEqualTo(TrackingEmailTrigger.NONE);
        assertThat(renderer.includesTrackingLink(initial.getEmailBody())).isTrue();
        assertThat(configService.disclosesEta(tenant.getId())).isTrue();
    }

    @Test
    void emailedPublicLinkResolvesTheSignedOrderAndRejectsRevokedLinks() {
        var linkRepository = mock(OrderTrackingLinkRepository.class);
        var tokens = new TrackingTokenService(Base64.getEncoder().encodeToString(new byte[32]));
        var publicLinks = new OrderTrackingLinkService(linkRepository, mock(OrderRepository.class), tokens);
        ReflectionTestUtils.setField(publicLinks, "trackingBaseUrl", "https://swift.example/track/");
        var link = OrderTrackingLink.builder().trackingId(UUID.randomUUID())
                .orderId(UUID.randomUUID()).expiresAt(OffsetDateTime.now().plusDays(1)).build();
        when(linkRepository.findById(link.getTrackingId())).thenReturn(Optional.of(link));

        String url = publicLinks.generateTrackingUrl(link);
        assertThat(url).startsWith("https://swift.example/track/" + link.getTrackingId());
        String token = url.substring(url.lastIndexOf('/') + 1);
        assertThat(publicLinks.validateToken(token).getOrderId()).isEqualTo(link.getOrderId());
        assertThatThrownBy(() -> publicLinks.validateToken(token + "x")).isInstanceOf(AppException.class);
        link.setRevokedAt(OffsetDateTime.now());
        assertThatThrownBy(() -> publicLinks.validateToken(token)).isInstanceOf(AppException.class);
    }
}
