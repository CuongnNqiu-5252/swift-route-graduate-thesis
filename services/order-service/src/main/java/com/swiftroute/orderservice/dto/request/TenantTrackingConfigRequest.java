package com.swiftroute.orderservice.dto.request;

import com.swiftroute.orderservice.entity.enums.TrackingEmailTrigger;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record TenantTrackingConfigRequest(

        @NotNull Boolean discloseEta,

        @NotNull TrackingEmailTrigger emailTrigger,

        @Size(max = 255) String emailSenderName,

        @Size(max = 255) String emailSubject,

        @Size(max = 32000) String emailBody

) {
}
