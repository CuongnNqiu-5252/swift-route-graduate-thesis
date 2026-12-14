package com.swiftroute.driverservice.dto.request;

import java.math.BigDecimal;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

@JsonIgnoreProperties(ignoreUnknown = true)
public record SepayWebhookPayload(
        Long id,
        String gateway,
        @JsonProperty("transactionDate")
        @JsonAlias("transaction_date")
        String transactionDate,
        @JsonProperty("accountNumber")
        @JsonAlias("account_number")
        String accountNumber,
        @JsonProperty("subAccount")
        @JsonAlias("sub_account")
        String subAccount,
        String code,
        String content,
        @JsonProperty("transferType")
        @JsonAlias("transfer_type")
        String transferType,
        String description,
        @JsonProperty("transferAmount")
        @JsonAlias("transfer_amount")
        BigDecimal transferAmount,
        BigDecimal accumulated,
        @JsonProperty("referenceCode")
        @JsonAlias("reference_code")
        String referenceCode) {
}
