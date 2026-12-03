package com.swiftroute.orderservice.entity;

import java.util.List;
import java.util.Set;

public enum CustomFieldType {
    TEXT("INPUT TEXTAREA", "minLength maxLength", "placeholder rows"),
    NUMBER("NUMBER_INPUT SLIDER", "min max step precision", "unit placeholder"),
    BOOLEAN("CHECKBOX SWITCH RADIO", "", "trueLabel falseLabel"),
    SELECT("DROPDOWN RADIO", "options", "placeholder"),
    MULTI_SELECT("MULTI_DROPDOWN CHECKBOX_GROUP", "options minSelections maxSelections", "placeholder"),
    DATE("DATE_PICKER", "minDate maxDate", ""),
    TIME("TIME_PICKER", "minTime maxTime", ""),
    DATETIME("DATETIME_PICKER", "minDateTime maxDateTime", ""),
    IMAGE("IMAGE_UPLOAD", "minImages maxImages maxFileSizeMb allowedFormats", "");

    public final List<String> displays;
    public final Set<String> validationKeys;
    public final Set<String> displayKeys;

    CustomFieldType(String displays, String validation, String display) {
        this.displays = List.of(displays.split(" "));
        validationKeys = validation.isEmpty() ? Set.of() : Set.of(validation.split(" "));
        displayKeys = display.isEmpty() ? Set.of() : Set.of(display.split(" "));
    }
}
