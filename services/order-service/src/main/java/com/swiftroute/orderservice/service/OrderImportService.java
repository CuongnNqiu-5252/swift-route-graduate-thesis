package com.swiftroute.orderservice.service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import tools.jackson.databind.annotation.JsonDeserialize;
import com.swiftroute.orderservice.dto.request.CreateOrderRequest;
import com.swiftroute.orderservice.dto.request.ServiceDurationDeserializer;
import com.swiftroute.orderservice.entity.enums.OrderPriority;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;

import jakarta.validation.Validator;

@Service
public class OrderImportService {
    private static final String PENDING = "NEEDS_ADDRESS";
    private static final String CREATED = "CREATED";
    private static final String DUPLICATE = "DUPLICATE";
    private static final List<String> CORRECTION_COLUMNS = List.of("originalLine", "errorColumn", "errorReason");

    public record Row(int line, String externalOrderCode, String recipientName, String recipientPhone, String recipientEmail,
            String deliveryAddress, Double deliveryLat, Double deliveryLng,
            OffsetDateTime timeWindowStart, OffsetDateTime timeWindowEnd, Double weightKg,
            String notes, OrderPriority priority,
            @JsonDeserialize(using = ServiceDurationDeserializer.class) Integer serviceDurationMinutes) {
        public Row {
            recipientEmail = recipientEmail == null || recipientEmail.isBlank() ? null : recipientEmail.trim();
            if (priority == null) {
                priority = OrderPriority.NORMAL;
            }
        }

        public Row(int line, String externalOrderCode, String recipientName, String recipientPhone,
                String deliveryAddress, Double deliveryLat, Double deliveryLng,
                OffsetDateTime timeWindowStart, OffsetDateTime timeWindowEnd, Double weightKg,
                String notes, OrderPriority priority, Integer serviceDurationMinutes) {
            this(line, externalOrderCode, recipientName, recipientPhone, null, deliveryAddress,
                    deliveryLat, deliveryLng, timeWindowStart, timeWindowEnd, weightKg,
                    notes, priority, serviceDurationMinutes);
        }

        public Row(int line, String externalOrderCode, String recipientName, String recipientPhone,
                String deliveryAddress, Double deliveryLat, Double deliveryLng,
                OffsetDateTime timeWindowStart, OffsetDateTime timeWindowEnd, Double weightKg,
                String notes) {
            this(line, externalOrderCode, recipientName, recipientPhone, deliveryAddress,
                    deliveryLat, deliveryLng, timeWindowStart, timeWindowEnd, weightKg,
                    notes, OrderPriority.NORMAL, null);
        }

        CreateOrderRequest withAddress(String address, Double lat, Double lng) {
            return new CreateOrderRequest(externalOrderCode.trim(), serviceDurationMinutes, null, null,
                    recipientName, recipientPhone, recipientEmail,
                    null, null, null, null, lat, lng, address, timeWindowStart, timeWindowEnd,
                    weightKg, null, null, notes, priority);
        }
    }

    public record Result(int line, String externalOrderCode, String status, String errorCode, String message) {
    }

    public record Preview(List<Row> rows, List<Result> errors) {
    }

    public record Correction(int line, String column, String message) {
    }

    public record Pending(String externalOrderCode, String recipientName, String deliveryAddress) {
    }

    public record Address(String deliveryAddress, Double deliveryLat, Double deliveryLng) {
    }

    public record ImportResult() {
    }

    private final JdbcTemplate jdbc;
    private final Validator validator;
    private final OrderService orders;
    private final TransactionTemplate transactions;

    public OrderImportService(JdbcTemplate jdbc, Validator validator, OrderService orders,
            PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.validator = validator;
        this.orders = orders;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public List<Result> importExcel(
            MultipartFile file,
            UUID tenant,
            UUID user,
            String role) {
        Preview preview = previewExcel(file);
        List<Result> results = new ArrayList<>(preview.errors());
        results.addAll(submit(preview.rows(), tenant, user, role));
        results.sort(Comparator.comparingInt(Result::line));
        return results;
    }

    public Preview previewExcel(MultipartFile file) {
        validateExcelFile(file);

        List<Row> validRows = new ArrayList<>();
        List<Result> invalidResults = new ArrayList<>();
        DataFormatter formatter = new DataFormatter();

        try (InputStream input = file.getInputStream();
                XSSFWorkbook workbook = new XSSFWorkbook(input)) {

            if (workbook.getNumberOfSheets() == 0) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel không có dữ liệu vận đơn");
            }
            Sheet sheet = workbook.getSheetAt(0);
            if (sheet == null || sheet.getLastRowNum() < 1) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel không có dữ liệu vận đơn");
            }

            Map<String, Integer> columns = readHeaders(sheet.getRow(0), formatter);
            int dataRowCount = 0;

            for (int i = 1; i <= sheet.getLastRowNum(); i++) {
                org.apache.poi.ss.usermodel.Row excelRow = sheet.getRow(i);
                if (excelRow == null || isBlankRow(excelRow, formatter)) {
                    continue;
                }
                dataRowCount++;
                if (dataRowCount > 200) {
                    throw new AppException(ErrorCode.VALIDATION_ERROR,
                            "Mỗi file chỉ được chứa tối đa 200 dòng vận đơn.");
                }

                int line = i + 1;
                String externalCode = readCell(excelRow, columns, "externalOrderCode", formatter);

                try {
                    Row row = parseExcelRow(excelRow, columns, line, formatter);
                    validatedImportRequest(row, true);
                    validRows.add(row);
                } catch (IllegalArgumentException | AppException ex) {
                    invalidResults.add(new Result(
                            line,
                            externalCode.isBlank() ? "DÒNG-" + line : externalCode,
                            "INVALID",
                            "INVALID_EXCEL_DATA",
                            ex.getMessage()));
                }
            }

            if (dataRowCount == 0) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel không có dòng vận đơn nào.");
            }

        } catch (AppException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Không thể đọc nội dung file Excel: " + ex.getMessage());
        }

        return new Preview(validRows, invalidResults);
    }

    public byte[] exportExcelErrors(MultipartFile file, List<Correction> issues) {
        validateExcelFile(file);
        if (issues == null || issues.isEmpty() || issues.size() > 200) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Cần chọn từ 1 đến 200 dòng lỗi để tải.");
        }
        var byLine = new TreeMap<Integer, Correction>();
        for (Correction issue : issues) {
            if (issue == null || issue.line() < 2 || issue.line() > 1_048_576
                    || (issue.column() != null && issue.column().length() > 100)
                    || (issue.message() != null && issue.message().length() > 32_767)
                    || byLine.putIfAbsent(issue.line(), issue) != null) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Danh sách dòng lỗi không hợp lệ.");
            }
        }

        DataFormatter formatter = new DataFormatter();
        try (InputStream input = file.getInputStream(); XSSFWorkbook source = new XSSFWorkbook(input);
                XSSFWorkbook report = new XSSFWorkbook(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            if (source.getNumberOfSheets() == 0) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel không có dữ liệu vận đơn");
            }
            Sheet original = source.getSheetAt(0);
            var sourceHeader = original.getRow(0);
            Map<String, Integer> headers = readHeaders(sourceHeader, formatter);
            int width = sourceHeader.getLastCellNum();
            for (int line : byLine.keySet()) {
                var row = original.getRow(line - 1);
                if (row == null || isBlankRow(row, formatter)) {
                    throw new AppException(ErrorCode.VALIDATION_ERROR, "Dòng lỗi không có trong file Excel.");
                }
                width = Math.max(width, row.getLastCellNum());
            }

            List<Integer> sourceColumns = new ArrayList<>();
            Set<Integer> metadata = new HashSet<>();
            for (String column : CORRECTION_COLUMNS) {
                Integer index = headers.get(column);
                if (index != null) metadata.add(index);
            }
            for (int column = 0; column < width; column++) {
                if (!metadata.contains(column)) sourceColumns.add(column);
            }
            if (sourceColumns.size() + CORRECTION_COLUMNS.size() > 16_384) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel có quá nhiều cột để thêm thông tin lỗi.");
            }

            var sheet = report.createSheet("Order import errors");
            var header = sheet.createRow(0);
            var headerStyle = report.createCellStyle();
            var font = report.createFont();
            font.setBold(true);
            headerStyle.setFont(font);
            var reasonStyle = report.createCellStyle();
            reasonStyle.setWrapText(true);
            for (int column = 0; column < CORRECTION_COLUMNS.size(); column++) {
                header.createCell(column).setCellValue(CORRECTION_COLUMNS.get(column));
            }
            copyImportCells(sourceHeader, header, sourceColumns, formatter);
            for (Cell cell : header) cell.setCellStyle(headerStyle);
            sheet.createFreezePane(0, 1);
            sheet.setDefaultColumnWidth(20);
            sheet.setColumnWidth(2, 65 * 256);

            int targetLine = 1;
            for (Correction issue : byLine.values()) {
                var sourceRow = original.getRow(issue.line() - 1);
                var target = sheet.createRow(targetLine++);
                String originalLine = readCell(sourceRow, headers, "originalLine", formatter);
                target.createCell(0).setCellValue(originalLine.matches("[0-9]+") ? originalLine : String.valueOf(issue.line()));
                target.createCell(1).setCellValue(issue.column());
                target.createCell(2).setCellValue(issue.message());
                target.getCell(2).setCellStyle(reasonStyle);
                copyImportCells(sourceRow, target, sourceColumns, formatter);
            }
            report.write(bytes);
            return bytes.toByteArray();
        } catch (IOException ex) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Không thể tạo file tải dòng lỗi từ Excel.");
        }
    }

    private void copyImportCells(org.apache.poi.ss.usermodel.Row source, org.apache.poi.ss.usermodel.Row target,
            List<Integer> columns, DataFormatter formatter) {
        for (int index = 0; index < columns.size(); index++) {
            Cell cell = source.getCell(columns.get(index), org.apache.poi.ss.usermodel.Row.MissingCellPolicy.RETURN_BLANK_AS_NULL);
            if (cell == null) continue;
            String value = cell.getCellType() == CellType.NUMERIC && DateUtil.isCellDateFormatted(cell)
                    ? cell.getLocalDateTimeCellValue().toString() : formatter.formatCellValue(cell);
            target.createCell(index + CORRECTION_COLUMNS.size()).setCellValue(value);
        }
    }

    private void validateExcelFile(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel không được để trống");
        }
        String filename = file.getOriginalFilename();
        if (filename == null || !filename.toLowerCase(Locale.ROOT).endsWith(".xlsx")) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "Chỉ hỗ trợ file Excel .xlsx");
        }
    }

    public List<Result> submit(List<Row> rows, UUID tenant, UUID user, String role) {
        return rows.stream().map(row -> {
            try {
                String status = transactions.execute(transaction -> importRow(row, tenant, user, role));
                return new Result(row.line(), row.externalOrderCode(), status, null, null);
            } catch (AppException error) {
                return new Result(row.line(), row.externalOrderCode(), "INVALID",
                        error.getErrorCode().name(), error.getMessage());
            }
        }).toList();
    }

    private String importRow(Row row, UUID tenant, UUID user, String role) {
        boolean pending = row.deliveryAddress() == null || row.deliveryAddress().isBlank()
                || !validCoordinate(row.deliveryLat(), 90) || !validCoordinate(row.deliveryLng(), 180);
        var request = validatedImportRequest(row, pending);
        if (pending) {
            int inserted = jdbc.update("""
                    INSERT INTO order_import_rows (tenant_id, source_code, recipient_name, recipient_phone, recipient_email,
                        original_address, window_start, window_end, weight_kg, notes, priority, service_duration_minutes)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
                    """, tenant, request.externalOrderCode(), row.recipientName(), row.recipientPhone(),
                    request.recipientEmail(), row.deliveryAddress(), row.timeWindowStart(), row.timeWindowEnd(), row.weightKg(),
                    row.notes(), request.priority().name(), request.serviceDurationMinutes());
            if (inserted == 0)
                return DUPLICATE;
            if (!orderExists(tenant, request.externalOrderCode()))
                return PENDING;
            jdbc.update("DELETE FROM order_import_rows WHERE tenant_id = ? AND source_code = ?",
                    tenant, request.externalOrderCode());
            return DUPLICATE;
        }
        int reserved = jdbc.update("""
                INSERT INTO order_import_rows (tenant_id, source_code) VALUES (?, ?) ON CONFLICT DO NOTHING
                """, tenant, request.externalOrderCode());
        if (reserved == 0)
            return DUPLICATE;
        if (orderExists(tenant, request.externalOrderCode())) {
            jdbc.update("DELETE FROM order_import_rows WHERE tenant_id = ? AND source_code = ?",
                    tenant, request.externalOrderCode());
            return DUPLICATE;
        }
        markCreated(tenant, request, user, role);
        return CREATED;
    }

    public List<Pending> pending(UUID tenant, String after) {
        return jdbc.query("""
                SELECT source_code, recipient_name, original_address FROM order_import_rows
                WHERE tenant_id = ? AND order_id IS NULL AND source_code > ? ORDER BY source_code LIMIT 51
                """, (rs, n) -> new Pending(rs.getString(1), rs.getString(2), rs.getString(3)), tenant, after);
    }

    public UUID complete(UUID tenant, UUID user, String role, String code, Address address) {
        return transactions.execute(transaction -> {
            var rows = jdbc.query("""
                    SELECT * FROM order_import_rows WHERE tenant_id = ? AND source_code = ? FOR UPDATE
                    """, (rs, n) -> new Row(0, rs.getString("source_code"), rs.getString("recipient_name"),
                    rs.getString("recipient_phone"), rs.getString("recipient_email"), null, null, null,
                    rs.getObject("window_start", OffsetDateTime.class),
                    rs.getObject("window_end", OffsetDateTime.class), rs.getObject("weight_kg", Double.class),
                    rs.getString("notes"),
                    parsePriority(rs.getString("priority")), rs.getObject("service_duration_minutes", Integer.class)),
                    tenant, code);
            if (rows.isEmpty())
                throw new AppException(ErrorCode.ORDER_NOT_FOUND);
            UUID existing = jdbc.queryForObject("""
                    SELECT order_id FROM order_import_rows WHERE tenant_id = ? AND source_code = ?
                    """, UUID.class, tenant, code);
            if (existing != null)
                return existing;
            var request = rows.getFirst().withAddress(address.deliveryAddress(), address.deliveryLat(),
                    address.deliveryLng());
            validate(request, false);
            if (orderExists(tenant, code)) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Mã đơn nguồn đã có vận đơn");
            }
            return markCreated(tenant, request, user, role);
        });
    }

    private boolean orderExists(UUID tenant, String code) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM orders WHERE tenant_id = ? AND external_order_code = ?)
                """, Boolean.class, tenant, code));
    }

    public boolean cancel(UUID tenant, String code) {
        return jdbc.update("""
                DELETE FROM order_import_rows WHERE tenant_id = ? AND source_code = ? AND order_id IS NULL
                """, tenant, code) == 1;
    }

    private UUID markCreated(UUID tenant, CreateOrderRequest request, UUID user, String role) {
        UUID orderId = orders.createOrder(request, user, tenant, role).orderId();
        jdbc.update("""
                UPDATE order_import_rows SET order_id = ?, recipient_name = NULL, recipient_phone = NULL, recipient_email = NULL,
                    original_address = NULL, window_start = NULL, window_end = NULL, weight_kg = NULL,
                    notes = NULL, priority = NULL, service_duration_minutes = NULL
                WHERE tenant_id = ? AND source_code = ?
                """, orderId, tenant, request.externalOrderCode());
        return orderId;
    }

    private static boolean validCoordinate(Double value, int limit) {
        return value != null && Double.isFinite(value) && Math.abs(value) <= limit;
    }

    private CreateOrderRequest validatedImportRequest(Row row, boolean allowMissingPoint) {
        if (row.externalOrderCode() == null || row.externalOrderCode().isBlank()) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "externalOrderCode: Không được để trống.");
        }
        if (row.deliveryAddress() != null && row.deliveryAddress().length() > 500) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "deliveryAddress: Tối đa 500 ký tự.");
        }
        var request = row.withAddress(row.deliveryAddress(), row.deliveryLat(), row.deliveryLng());
        validate(request, allowMissingPoint);
        return request;
    }

    private void validate(CreateOrderRequest request, boolean allowMissingPoint) {
        validator.validate(request).stream()
                .filter(v -> !allowMissingPoint || switch (v.getPropertyPath().toString()) {
                    case "deliveryAddress", "deliveryLat", "deliveryLng" -> false;
                    default -> true;
                })
                .map(v -> v.getPropertyPath() + ": " + v.getMessage()).sorted().findFirst()
                .ifPresent(message -> {
                    throw new AppException(ErrorCode.VALIDATION_ERROR, message);
                });
        if (!Double.isFinite(request.weightKg())) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "weightKg: không hợp lệ");
        }
        if (!request.hasValidTimeWindow()) {
            if (request.timeWindowStart() == null || request.timeWindowEnd() == null) {
                String field = request.timeWindowStart() == null ? "timeWindowStart" : "timeWindowEnd";
                throw new AppException(ErrorCode.VALIDATION_ERROR,
                        field + ": Nhập đủ hai mốc giờ hẹn hoặc để trống cả hai.");
            }
            throw new AppException(ErrorCode.VALIDATION_ERROR,
                    "timeWindowEnd: Giờ kết thúc phải sau giờ bắt đầu.");
        }
    }

    private Row parseExcelRow(
            org.apache.poi.ss.usermodel.Row excelRow,
            Map<String, Integer> columns,
            int line,
            DataFormatter formatter) {
        String externalOrderCode = readCell(
                excelRow, columns, "externalOrderCode", formatter);

        String recipientName = readCell(
                excelRow, columns, "recipientName", formatter);

        String recipientPhone = readCell(
                excelRow, columns, "recipientPhone", formatter);

        String emailColumn = columns.containsKey("recipientEmail") || columns.containsKey("recipientemail")
                ? "recipientEmail" : "email";
        String recipientEmail = readCell(excelRow, columns, emailColumn, formatter);

        String deliveryAddress = readCell(
                excelRow, columns, "deliveryAddress", formatter);

        Double deliveryLat = parseDouble(
                readCell(excelRow, columns, "deliveryLat", formatter),
                "deliveryLat");

        Double deliveryLng = parseDouble(
                readCell(excelRow, columns, "deliveryLng", formatter),
                "deliveryLng");

        OffsetDateTime timeWindowStart = parseDate(
                excelRow, columns, "timeWindowStart", formatter);

        OffsetDateTime timeWindowEnd = parseDate(
                excelRow, columns, "timeWindowEnd", formatter);

        Double weightKg = parseDouble(
                readCell(excelRow, columns, "weightKg", formatter),
                "weightKg");

        String notes = readCell(
                excelRow, columns, "notes", formatter);

        OrderPriority priority = parsePriority(
                readCell(excelRow, columns, "priority", formatter));

        return new Row(
                line,
                externalOrderCode,
                recipientName,
                recipientPhone,
                recipientEmail,
                deliveryAddress,
                deliveryLat,
                deliveryLng,
                timeWindowStart,
                timeWindowEnd,
                weightKg,
                notes,
                priority,
                parseServiceDuration(readCell(excelRow, columns, "serviceDurationMinutes", formatter)));
    }

    private Integer parseServiceDuration(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            int minutes = new BigDecimal(raw).intValueExact();
            if (minutes >= 0) {
                return minutes;
            }
        } catch (NumberFormatException | ArithmeticException ignored) {
            // Report a row-level validation error below.
        }
        throw new IllegalArgumentException(
                "serviceDurationMinutes: Phải là số nguyên không âm và không vượt quá 2147483647.");
    }

    private OrderPriority parsePriority(String value) {
        if (value == null || value.isBlank()) {
            return OrderPriority.NORMAL;
        }
        String normalized = value.trim().toUpperCase(Locale.ROOT);
        return switch (normalized) {
            case "NORMAL", "BÌNH THƯỜNG", "BINH THUONG" -> OrderPriority.NORMAL;
            case "HIGH", "CAO", "ƯU TIÊN CAO", "UU TIEN CAO" -> OrderPriority.HIGH;
            case "URGENT", "KHẨN CẤP", "KHAN CAP", "KHẨN", "KHAN" -> OrderPriority.URGENT;
            default -> throw new IllegalArgumentException(
                    "priority: Chọn NORMAL, HIGH hoặc URGENT.");
        };
    }

    private String readCell(
            org.apache.poi.ss.usermodel.Row row,
            Map<String, Integer> columns,
            String columnName,
            DataFormatter formatter) {
        Integer index = columns.get(columnName);
        if (index == null) {
            index = columns.get(columnName.toLowerCase(Locale.ROOT));
        }
        if (index == null) {
            index = columns.get(toCamelCase(columnName));
        }

        if (index == null) {
            return "";
        }

        Cell cell = row.getCell(
                index,
                org.apache.poi.ss.usermodel.Row.MissingCellPolicy.RETURN_BLANK_AS_NULL);

        if (cell == null) {
            return "";
        }

        return formatter.formatCellValue(cell).trim();
    }

    private Double parseDouble(String value, String field) {
        if (value == null || value.isBlank()) {
            return null;
        }

        try {
            double result = Double.parseDouble(value);

            if (!Double.isFinite(result)) {
                throw new NumberFormatException();
            }

            return result;
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException(
                    field + ": Phải là số hợp lệ.");
        }
    }

    private BigDecimal parseDecimal(String value, String field) {
        if (value == null || value.isBlank()) {
            return null;
        }

        try {
            return new BigDecimal(value);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException(
                    field + " phải là số hợp lệ");
        }
    }

    private OffsetDateTime parseDate(
            org.apache.poi.ss.usermodel.Row row,
            Map<String, Integer> columns,
            String field,
            DataFormatter formatter) {
        Integer index = columns.get(field);

        if (index == null) {
            return null;
        }

        Cell cell = row.getCell(index);

        if (cell == null || cell.getCellType() == CellType.BLANK) {
            return null;
        }

        if (cell.getCellType() == CellType.NUMERIC
                && DateUtil.isCellDateFormatted(cell)) {

            return cell.getLocalDateTimeCellValue()
                    .atZone(ZoneId.of("Asia/Ho_Chi_Minh"))
                    .toOffsetDateTime();
        }

        String value = readCell(row, columns, field, formatter);

        if (value.isBlank()) {
            return null;
        }

        try {
            return OffsetDateTime.parse(value);
        } catch (DateTimeParseException ex) {
            try {
                return java.time.LocalDateTime.parse(value.replace(" ", "T"))
                        .atZone(ZoneId.of("Asia/Ho_Chi_Minh"))
                        .toOffsetDateTime();
            } catch (DateTimeParseException ignored) {
                throw new IllegalArgumentException(
                        field + ": Nhập ngày giờ theo mẫu 2026-01-15T08:00:00+07:00. Kiểm tra xem dữ liệu có bị lệch cột.");
            }
        }
    }

    private Map<String, Integer> readHeaders(
            org.apache.poi.ss.usermodel.Row header,
            DataFormatter formatter) {
        if (header == null) {
            throw new AppException(ErrorCode.VALIDATION_ERROR, "File Excel thiếu dòng tiêu đề");
        }

        Map<String, Integer> columns = new HashMap<>();

        for (Cell cell : header) {
            String name = formatter.formatCellValue(cell).trim();
            if (!name.isEmpty()) {
                columns.put(name, cell.getColumnIndex());
                columns.put(name.toLowerCase(Locale.ROOT), cell.getColumnIndex());
                columns.put(toCamelCase(name), cell.getColumnIndex());
            }
        }

        List<String> requiredHeaders = List.of(
                "externalOrderCode",
                "recipientName",
                "recipientPhone",
                "weightKg");

        for (String name : requiredHeaders) {
            if (!columns.containsKey(name) && !columns.containsKey(name.toLowerCase(Locale.ROOT))) {
                throw new AppException(ErrorCode.VALIDATION_ERROR, "Thiếu cột bắt buộc trong file Excel: " + name);
            }
        }

        return columns;
    }

    private static String toCamelCase(String s) {
        if (s == null || s.isBlank())
            return "";
        StringBuilder sb = new StringBuilder();
        boolean nextUpper = false;
        for (char c : s.toCharArray()) {
            if (c == '_' || c == '-' || Character.isWhitespace(c)) {
                nextUpper = true;
            } else if (nextUpper) {
                sb.append(Character.toUpperCase(c));
                nextUpper = false;
            } else {
                sb.append(Character.toLowerCase(c));
            }
        }
        return sb.toString();
    }

    private boolean isBlankRow(
            org.apache.poi.ss.usermodel.Row row,
            DataFormatter formatter) {
        for (Cell cell : row) {
            if (!formatter.formatCellValue(cell)
                    .trim().isEmpty()) {
                return false;
            }
        }
        return true;
    }
}
