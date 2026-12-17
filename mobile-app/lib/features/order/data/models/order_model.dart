import 'package:swiftroute_app/features/order/data/models/order_custom_field.dart';
// features/order/data/models/order_model.dart

enum OrderStatus {
  readyForDispatch,
  planned,
  inTransit,
  delivered,
  returning,
  returned,
  failed,
  cancelled;

  static OrderStatus fromString(String? value) {
    switch (value?.toUpperCase()) {
      case 'READY_FOR_DISPATCH':
      case 'PAID':
        return OrderStatus.readyForDispatch;
      case 'PLANNED':
        return OrderStatus.planned;
      case 'IN_TRANSIT':
        return OrderStatus.inTransit;
      case 'DELIVERED':
        return OrderStatus.delivered;
      case 'RETURNING':
        return OrderStatus.returning;
      case 'RETURNED':
        return OrderStatus.returned;
      case 'FAILED':
        return OrderStatus.failed;
      case 'CANCELLED':
        return OrderStatus.cancelled;
      default:
        return OrderStatus.readyForDispatch;
    }
  }

  String toServerString() {
    switch (this) {
      case OrderStatus.readyForDispatch:
        return 'READY_FOR_DISPATCH';
      case OrderStatus.planned:
        return 'PLANNED';
      case OrderStatus.inTransit:
        return 'IN_TRANSIT';
      case OrderStatus.delivered:
        return 'DELIVERED';
      case OrderStatus.returning:
        return 'RETURNING';
      case OrderStatus.returned:
        return 'RETURNED';
      case OrderStatus.failed:
        return 'FAILED';
      case OrderStatus.cancelled:
        return 'CANCELLED';
    }
  }

  String get displayName {
    switch (this) {
      case OrderStatus.readyForDispatch:
        return 'Đang tìm tài xế';
      case OrderStatus.planned:
        return 'Đã phân công';
      case OrderStatus.inTransit:
        return 'Đang giao hàng';
      case OrderStatus.delivered:
        return 'Đã giao';
      case OrderStatus.returning:
        return 'Đang hoàn kho';
      case OrderStatus.returned:
        return 'Đã hoàn kho';
      case OrderStatus.failed:
        return 'Giao thất bại';
      case OrderStatus.cancelled:
        return 'Đã huỷ';
    }
  }
}

enum DeliveryTaskStatus {
  outForDelivery,
  completed,
  failed,
  cancelled;

  static DeliveryTaskStatus? fromString(String? value) =>
      switch (value?.toUpperCase()) {
        'ASSIGNED' ||
        'ACCEPTED' ||
        'ARRIVED' ||
        'PICKED_UP' ||
        'OUT_FOR_DELIVERY' => DeliveryTaskStatus.outForDelivery,
        'COMPLETED' => DeliveryTaskStatus.completed,
        'FAILED' => DeliveryTaskStatus.failed,
        'CANCELLED' => DeliveryTaskStatus.cancelled,
        _ => null,
      };

  String get serverValue => switch (this) {
    DeliveryTaskStatus.outForDelivery => 'OUT_FOR_DELIVERY',
    DeliveryTaskStatus.completed => 'COMPLETED',
    DeliveryTaskStatus.failed => 'FAILED',
    DeliveryTaskStatus.cancelled => 'CANCELLED',
  };

  String get displayName => switch (this) {
    DeliveryTaskStatus.outForDelivery => 'Đang đi giao',
    DeliveryTaskStatus.completed => 'Đã hoàn tất',
    DeliveryTaskStatus.failed => 'Cần xử lý',
    DeliveryTaskStatus.cancelled => 'Đã huỷ',
  };
}

class OrderModel {
  final String id;
  final String tenantId;
  final String? tenantName;
  final String? orderCode;
  final String? externalOrderCode;
  final String customerId;
  final String? senderName;
  final String? senderPhone;
  final String? recipientName;
  final String? recipientPhone;
  final String? pickupLocationId;
  final String? pickupLocationName;
  final double pickupLat;
  final double pickupLng;
  final double deliveryLat;
  final double deliveryLng;
  final String pickupAddress;
  final String deliveryAddress;
  final DateTime? timeWindowStart;
  final DateTime? timeWindowEnd;
  final double weightKg;
  final String? packageDescription;
  final String? notes;
  final Map<String, Object?> customFields;
  final List<OrderCustomField> customFieldDefinitions;
  final String priority;
  final double deliveryFee;
  final OrderStatus status;
  final DeliveryTaskStatus? deliveryTaskStatus;
  final String? deliveryTaskId;
  final String deliveryTaskType;
  final String? assignedDriverId;
  final DateTime createdAt;

  const OrderModel({
    required this.id,
    required this.tenantId,
    this.tenantName,
    this.orderCode,
    this.externalOrderCode,
    required this.customerId,
    this.senderName,
    this.senderPhone,
    this.recipientName,
    this.recipientPhone,
    this.pickupLocationId,
    this.pickupLocationName,
    required this.pickupLat,
    required this.pickupLng,
    required this.deliveryLat,
    required this.deliveryLng,
    required this.pickupAddress,
    required this.deliveryAddress,
    required this.timeWindowStart,
    required this.timeWindowEnd,
    required this.weightKg,
    this.packageDescription,
    this.notes,
    this.customFields = const {},
    this.customFieldDefinitions = const [],
    required this.priority,
    this.deliveryFee = 0,
    required this.status,
    this.deliveryTaskStatus,
    this.deliveryTaskId,
    this.deliveryTaskType = 'DELIVERY',
    this.assignedDriverId,
    required this.createdAt,
  });

  String get displayCode => (orderCode ?? externalOrderCode)?.trim() ?? '—';

  /// Stable grouping key for grouping multiple orders at the same warehouse/depot.
  String get pickupGroupKey {
    if (pickupLocationId != null && pickupLocationId!.isNotEmpty) {
      return pickupLocationId!;
    }
    return '${pickupLat.toStringAsFixed(4)},${pickupLng.toStringAsFixed(4)}';
  }

  /// Friendly warehouse / sender label for pickup stops.
  String get pickupDisplayName {
    if (pickupLocationName != null && pickupLocationName!.trim().isNotEmpty) {
      return pickupLocationName!.trim();
    }
    if (senderName != null && senderName!.trim().isNotEmpty) {
      return senderName!.trim();
    }
    if (tenantName != null && tenantName!.trim().isNotEmpty) {
      return 'Kho ${tenantName!.trim()}';
    }
    return 'Điểm lấy hàng';
  }

  /// Warehouse pickup confirmation is disabled; assigned forward stops go straight to delivery.
  bool get needsPickup => false;

  /// True when the forward delivery stop is active and ready to be delivered to the customer.
  bool get isOutForDelivery =>
      status != OrderStatus.cancelled &&
      deliveryTaskType != 'RETURN' &&
      deliveryTaskStatus != DeliveryTaskStatus.completed &&
      deliveryTaskStatus != DeliveryTaskStatus.failed &&
      deliveryTaskStatus != DeliveryTaskStatus.cancelled;

  /// True when this task represents a Return-to-Sender (RTS) trip back to the warehouse.
  bool get isReturnTask => deliveryTaskType == 'RETURN';

  factory OrderModel.fromJson(Map<String, dynamic> json) {
    final customFields = json['custom_fields'] ?? json['customFields'];
    final definitions =
        json['custom_field_definitions'] ?? json['customFieldDefinitions'];
    return OrderModel(
      customFieldDefinitions: definitions is List
          ? definitions
                .whereType<Map<String, dynamic>>()
                .map(OrderCustomField.fromJson)
                .where((item) => item.id.isNotEmpty)
                .toList(growable: false)
          : const [],
      id: json['order_id'] as String? ?? json['id'] as String? ?? '',
      tenantId: json['tenant_id'] as String? ?? '',
      tenantName: json['tenant_name'] as String?,
      orderCode: (json['order_code'] ?? json['orderCode']) as String?,
      externalOrderCode:
          (json['external_order_code'] ?? json['externalOrderCode']) as String?,
      customerId: json['customer_id'] as String? ?? '',
      senderName: json['sender_name'] as String?,
      senderPhone: json['sender_phone'] as String?,
      recipientName: json['recipient_name'] as String?,
      recipientPhone: json['recipient_phone'] as String?,
      pickupLocationId: json['pickup_location_id'] as String?,
      pickupLocationName: json['pickup_location_name'] as String?,
      pickupLat: (json['pickup_lat'] as num?)?.toDouble() ?? 0.0,
      pickupLng: (json['pickup_lng'] as num?)?.toDouble() ?? 0.0,
      deliveryLat: (json['delivery_lat'] as num?)?.toDouble() ?? 0.0,
      deliveryLng: (json['delivery_lng'] as num?)?.toDouble() ?? 0.0,
      pickupAddress: json['pickup_address'] as String? ?? '',
      deliveryAddress: json['delivery_address'] as String? ?? '',
      timeWindowStart: DateTime.tryParse(
        (json['time_window_start'] ?? json['timeWindowStart']) as String? ?? '',
      ),
      timeWindowEnd: DateTime.tryParse(
        (json['time_window_end'] ?? json['timeWindowEnd']) as String? ?? '',
      ),
      weightKg: (json['weight_kg'] as num?)?.toDouble() ?? 1.0,
      packageDescription: json['package_description'] as String?,
      notes: json['notes'] as String?,
      customFields: customFields is Map<String, dynamic>
          ? Map<String, Object?>.unmodifiable(customFields)
          : const {},
      priority: json['priority'] as String? ?? 'NORMAL',
      deliveryFee: (json['delivery_fee'] as num?)?.toDouble() ?? 0,
      status: OrderStatus.fromString(json['status'] as String?),
      deliveryTaskStatus: DeliveryTaskStatus.fromString(
        json['delivery_task_status'] as String? ??
            json['deliveryTaskStatus'] as String?,
      ),
      deliveryTaskId:
          json['delivery_task_id'] as String? ??
          json['deliveryTaskId'] as String?,
      deliveryTaskType:
          json['delivery_task_type'] as String? ??
          json['deliveryTaskType'] as String? ??
          'DELIVERY',
      assignedDriverId: json['assigned_driver_id'] as String?,
      createdAt:
          DateTime.tryParse(json['created_at'] as String? ?? '') ??
          DateTime.now(),
    );
  }

  Map<String, dynamic> toJson() => {
    'order_id': id,
    'tenant_id': tenantId,
    'tenant_name': tenantName,
    'order_code': orderCode,
    'external_order_code': externalOrderCode,
    'customer_id': customerId,
    'sender_name': senderName,
    'sender_phone': senderPhone,
    'recipient_name': recipientName,
    'recipient_phone': recipientPhone,
    'pickup_location_id': pickupLocationId,
    'pickup_location_name': pickupLocationName,
    'pickup_lat': pickupLat,
    'pickup_lng': pickupLng,
    'delivery_lat': deliveryLat,
    'delivery_lng': deliveryLng,
    'pickup_address': pickupAddress,
    'delivery_address': deliveryAddress,
    'time_window_start': timeWindowStart?.toUtc().toIso8601String(),
    'time_window_end': timeWindowEnd?.toUtc().toIso8601String(),
    'weight_kg': weightKg,
    'package_description': packageDescription,
    'notes': notes,
    if (customFields.isNotEmpty) 'custom_fields': customFields,
    if (customFieldDefinitions.isNotEmpty)
      'custom_field_definitions': customFieldDefinitions
          .map((item) => item.toJson())
          .toList(),
    'priority': priority,
    'delivery_fee': deliveryFee,
    'status': status.toServerString(),
    'delivery_task_status': deliveryTaskStatus?.serverValue,
    'delivery_task_id': deliveryTaskId,
    'delivery_task_type': deliveryTaskType,
    'assigned_driver_id': assignedDriverId,
    'created_at': createdAt.toUtc().toIso8601String(),
  };

  OrderModel copyWith({
    String? id,
    String? tenantId,
    String? tenantName,
    String? orderCode,
    String? externalOrderCode,
    String? customerId,
    String? senderName,
    String? senderPhone,
    String? recipientName,
    String? recipientPhone,
    String? pickupLocationId,
    String? pickupLocationName,
    double? pickupLat,
    double? pickupLng,
    double? deliveryLat,
    double? deliveryLng,
    String? pickupAddress,
    String? deliveryAddress,
    DateTime? timeWindowStart,
    DateTime? timeWindowEnd,
    double? weightKg,
    String? packageDescription,
    String? notes,
    Map<String, Object?>? customFields,
    String? priority,
    double? deliveryFee,
    OrderStatus? status,
    DeliveryTaskStatus? deliveryTaskStatus,
    String? deliveryTaskId,
    String? deliveryTaskType,
    String? assignedDriverId,
    DateTime? createdAt,
  }) {
    return OrderModel(
      id: id ?? this.id,
      tenantId: tenantId ?? this.tenantId,
      tenantName: tenantName ?? this.tenantName,
      orderCode: orderCode ?? this.orderCode,
      externalOrderCode: externalOrderCode ?? this.externalOrderCode,
      customerId: customerId ?? this.customerId,
      senderName: senderName ?? this.senderName,
      senderPhone: senderPhone ?? this.senderPhone,
      recipientName: recipientName ?? this.recipientName,
      recipientPhone: recipientPhone ?? this.recipientPhone,
      pickupLocationId: pickupLocationId ?? this.pickupLocationId,
      pickupLocationName: pickupLocationName ?? this.pickupLocationName,
      pickupLat: pickupLat ?? this.pickupLat,
      pickupLng: pickupLng ?? this.pickupLng,
      deliveryLat: deliveryLat ?? this.deliveryLat,
      deliveryLng: deliveryLng ?? this.deliveryLng,
      pickupAddress: pickupAddress ?? this.pickupAddress,
      deliveryAddress: deliveryAddress ?? this.deliveryAddress,
      timeWindowStart: timeWindowStart ?? this.timeWindowStart,
      timeWindowEnd: timeWindowEnd ?? this.timeWindowEnd,
      weightKg: weightKg ?? this.weightKg,
      packageDescription: packageDescription ?? this.packageDescription,
      notes: notes ?? this.notes,
      customFields: customFields ?? this.customFields,
      customFieldDefinitions: customFieldDefinitions,
      priority: priority ?? this.priority,
      deliveryFee: deliveryFee ?? this.deliveryFee,
      status: status ?? this.status,
      deliveryTaskStatus: deliveryTaskStatus ?? this.deliveryTaskStatus,
      deliveryTaskId: deliveryTaskId ?? this.deliveryTaskId,
      deliveryTaskType: deliveryTaskType ?? this.deliveryTaskType,
      assignedDriverId: assignedDriverId ?? this.assignedDriverId,
      createdAt: createdAt ?? this.createdAt,
    );
  }
}
