package com.swiftroute.orderservice.exception;

import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.annotation.JsonFormat;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

/**
 * Đồng bộ cấu trúc với ErrorCode của auth-service.
 * Mỗi mã lỗi gồm: code (số HTTP), message (tiếng Việt), statusCode (HTTP
 * Status).
 */
@Getter
@RequiredArgsConstructor
@JsonFormat(shape = JsonFormat.Shape.OBJECT)
public enum ErrorCode {
    // ===== Lỗi chung =====
    UNCATEGORIZED_EXCEPTION(500, "Lỗi hệ thống không xác định", HttpStatus.INTERNAL_SERVER_ERROR),
    UNAUTHENTICATED(401, "Bạn chưa đăng nhập hoặc token không hợp lệ", HttpStatus.UNAUTHORIZED),
    ACCESS_DENIED(403, "Bạn không có quyền thực hiện thao tác này", HttpStatus.FORBIDDEN),
    VALIDATION_ERROR(400, "Dữ liệu đầu vào không hợp lệ", HttpStatus.BAD_REQUEST),
    INVALID_EVIDENCE_FILE(400, "Tệp bằng chứng phải là ảnh JPEG, PNG hoặc WebP và không vượt quá 10 MB", HttpStatus.BAD_REQUEST),
    EVIDENCE_STORAGE_UNAVAILABLE(503, "Kho lưu trữ bằng chứng chưa sẵn sàng, vui lòng thử lại sau", HttpStatus.SERVICE_UNAVAILABLE),
    DELIVERY_PROOF_NOTE_REQUIRED(400, "Vui lòng nhập ghi chú giao hàng.", HttpStatus.BAD_REQUEST),
    DELIVERY_PROOF_PHOTO_REQUIRED(400, "Vui lòng đính kèm ảnh bằng chứng giao hàng.", HttpStatus.BAD_REQUEST),
    DELIVERY_PROOF_SIGNATURE_REQUIRED(400, "Vui lòng thu thập chữ ký người nhận.", HttpStatus.BAD_REQUEST),
    DELIVERY_PROOF_SIGNATURE_INVALID(400, "Chữ ký phải là ảnh PNG hợp lệ và không vượt quá 1 MB.", HttpStatus.BAD_REQUEST),
    DELIVERY_PROOF_RECIPIENT_INVALID(400, "Vui lòng nhập tên người nhận thực tế, tối đa 100 ký tự.", HttpStatus.BAD_REQUEST),
    DELIVERY_PROOF_LOCATION_INVALID(400, "Vui lòng cung cấp vị trí xác nhận giao hàng hợp lệ.", HttpStatus.BAD_REQUEST),

    // ===== Lỗi nghiệp vụ Order =====
    ORDER_NOT_FOUND(404, "Không tìm thấy đơn hàng", HttpStatus.NOT_FOUND),
    INVALID_ORDER_STATUS(400, "Trạng thái đơn hàng không hợp lệ hoặc không thể chuyển đổi", HttpStatus.BAD_REQUEST),
    ORDER_ALREADY_CANCELLED(400, "Đơn hàng đã bị huỷ, không thể cập nhật", HttpStatus.BAD_REQUEST),
    ORDER_NOT_DELETABLE(409, "Chỉ có thể xóa đơn chờ điều phối hoặc đã hủy, ngoài tuyến và chưa có hồ sơ giao nhận.", HttpStatus.CONFLICT),
    ORDER_DELETE_HAS_REFERENCES(409, "Đơn hàng còn liên kết với dữ liệu vận hành nên không thể xóa.", HttpStatus.CONFLICT),
    ORDER_BATCH_PRIORITY_CONFLICT(409, "Chỉ đổi mức ưu tiên theo lô cho đơn chờ điều phối ngoài tuyến.", HttpStatus.CONFLICT),
    ORDER_ACCESS_DENIED(403, "Bạn không có quyền truy cập đơn hàng này", HttpStatus.FORBIDDEN),

    // ===== Lỗi nghiệp vụ Tenant =====
    TENANT_NOT_FOUND(404, "Doanh nghiệp không tồn tại", HttpStatus.NOT_FOUND),
    TENANT_ALREADY_EXISTS(409, "Tên doanh nghiệp đã tồn tại", HttpStatus.CONFLICT),
    TENANT_SUSPENDED(403, "Tài khoản doanh nghiệp đang bị tạm khóa", HttpStatus.FORBIDDEN),
    TENANT_PENDING(403, "Tài khoản doanh nghiệp chưa được phê duyệt", HttpStatus.FORBIDDEN),
    TENANT_REJECTED(403, "Yêu cầu tạo doanh nghiệp đã bị từ chối", HttpStatus.FORBIDDEN),
    INVALID_TENANT_STATUS_TRANSITION(409, "Không thể chuyển trạng thái doanh nghiệp theo yêu cầu", HttpStatus.CONFLICT),
    EMAIL_NOT_VERIFIED(403, "Verify email before creating an organization", HttpStatus.FORBIDDEN),
    CONCURRENT_UPDATE(409, "Data changed concurrently; refresh and retry", HttpStatus.CONFLICT),
    ROUTE_MEASUREMENT_UNAVAILABLE(503, "Chưa tính lại được đường đi, vui lòng thử lại", HttpStatus.SERVICE_UNAVAILABLE),
    IDEMPOTENCY_CONFLICT(409, "Idempotency key was already used for a different request", HttpStatus.CONFLICT),
    VERIFICATION_INCOMPLETE(422, "Complete business profile, pickup point and delivery settings before submission", HttpStatus.UNPROCESSABLE_ENTITY),
    VERIFICATION_NOT_FOUND(404, "Verification request not found", HttpStatus.NOT_FOUND),
    INVALID_VERIFICATION_TRANSITION(409, "Invalid or concurrent verification decision", HttpStatus.CONFLICT),
    OPERATIONS_NOT_READY(409, "Tenant is not ready for this operation; check operational-readiness", HttpStatus.CONFLICT),
    OWNER_NOT_ACTIVE(400, "Chủ doanh nghiệp không tồn tại hoặc không hoạt động", HttpStatus.BAD_REQUEST),
    AUTH_SERVICE_UNAVAILABLE(503, "Không thể xác minh chủ doanh nghiệp vào lúc này", HttpStatus.SERVICE_UNAVAILABLE),

    // ===== Lỗi nghiệp vụ Dispatch Plan =====
    PLAN_NOT_FOUND(404, "Không tìm thấy kế hoạch điều phối", HttpStatus.NOT_FOUND),
    DRIVER_CANNOT_DECLINE_PLAN(409, "Lộ trình đã được phân công. Hãy báo sự cố nếu bạn không thể thực hiện chuyến.", HttpStatus.CONFLICT),
    INVALID_PLAN_STATUS(400, "Trạng thái kế hoạch không hợp lệ hoặc không thể chuyển đổi", HttpStatus.BAD_REQUEST),
    PLAN_MAX_ORDERS_EXCEEDED(422, "Tuyến đích đã đạt số đơn gộp tối đa mỗi chuyến", HttpStatus.UNPROCESSABLE_ENTITY),
    ROUTE_INSERT_NOT_FEASIBLE(422, "Không tìm được vị trí phù hợp để chèn đơn vào tuyến.", HttpStatus.UNPROCESSABLE_ENTITY),
    PLAN_PICKUP_MISMATCH(422, "Chỉ có thể chuyển đơn giữa các tuyến cùng điểm lấy hàng", HttpStatus.UNPROCESSABLE_ENTITY),

    // ===== Lỗi nghiệp vụ Pickup Locations =====
    PICKUP_LOCATION_NOT_FOUND(404, "Điểm lấy hàng không tồn tại hoặc không thuộc doanh nghiệp của bạn", HttpStatus.NOT_FOUND),
    PICKUP_LOCATION_INACTIVE(400, "Điểm lấy hàng đang ngừng hoạt động", HttpStatus.BAD_REQUEST),
    CANNOT_DELETE_DEFAULT_PICKUP_LOCATION(400, "Không thể xoá điểm lấy hàng mặc định duy nhất đang hoạt động", HttpStatus.BAD_REQUEST),

    // ===== Lỗi nghiệp vụ Delivery Zones =====
    DELIVERY_OUT_OF_ZONE(422, "Địa chỉ giao hàng nằm ngoài phạm vi phục vụ của doanh nghiệp", HttpStatus.UNPROCESSABLE_ENTITY);

    private final int code;
    private final String message;
    private final HttpStatus statusCode;
}
