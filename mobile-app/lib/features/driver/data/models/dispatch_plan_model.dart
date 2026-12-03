import 'dart:convert';

import 'package:swiftroute_app/core/utils/polyline_decoder.dart';

class DispatchPlanModel {
  final String planId;
  final String? routeCode;
  final String tenantId;
  final String planStatus;
  final String? driverId;
  final double totalDistanceKm;
  final int estimatedDurationMinutes;
  final String? triggerType;
  final int orderCount;
  final List<String> orderedStopIds;
  final String? routeWaypoints;
  final DateTime? dispatchedAt;
  final DateTime createdAt;
  final DateTime? updatedAt;

  const DispatchPlanModel({
    required this.planId,
    this.routeCode,
    required this.tenantId,
    required this.planStatus,
    this.driverId,
    required this.totalDistanceKm,
    required this.estimatedDurationMinutes,
    this.triggerType,
    required this.orderCount,
    required this.orderedStopIds,
    this.routeWaypoints,
    this.dispatchedAt,
    required this.createdAt,
    this.updatedAt,
  });

  factory DispatchPlanModel.fromJson(Map<String, dynamic> json) {
    final rawStops = json['ordered_stop_ids'] ?? json['orderedStopIds'];
    final rawWaypoints = json['route_waypoints'] ?? json['routeWaypoints'];
    final stopIds = rawStops is List
        ? rawStops.map((e) => e.toString()).toList()
        : <String>[];

    return DispatchPlanModel(
      planId: (json['plan_id'] ?? json['planId'] ?? '').toString(),
      routeCode: (json['route_code'] ?? json['routeCode'])?.toString(),
      tenantId: (json['tenant_id'] ?? json['tenantId'] ?? '').toString(),
      planStatus: (json['plan_status'] ?? json['planStatus'] ?? 'DISPATCHED')
          .toString(),
      driverId: (json['driver_id'] ?? json['driverId'])?.toString(),
      totalDistanceKm: (json['total_distance_km'] as num?)?.toDouble() ?? 0.0,
      estimatedDurationMinutes:
          (json['estimated_duration_minutes'] as num?)?.toInt() ?? 0,
      triggerType: (json['trigger_type'] ?? json['triggerType'])?.toString(),
      orderCount: (json['order_count'] as num?)?.toInt() ?? stopIds.length,
      orderedStopIds: stopIds,
      routeWaypoints: switch (rawWaypoints) {
        String value => value,
        List<dynamic> value => jsonEncode(value),
        _ => null,
      },
      dispatchedAt: _parseDate(json['dispatched_at'] ?? json['dispatchedAt']),
      createdAt:
          _parseDate(json['created_at'] ?? json['createdAt']) ?? DateTime.now(),
      updatedAt: _parseDate(json['updated_at'] ?? json['updatedAt']),
    );
  }

  Map<String, dynamic> toJson() => {
    'plan_id': planId,
    'route_code': routeCode,
    'tenant_id': tenantId,
    'plan_status': planStatus,
    'driver_id': driverId,
    'total_distance_km': totalDistanceKm,
    'estimated_duration_minutes': estimatedDurationMinutes,
    'trigger_type': triggerType,
    'order_count': orderCount,
    'ordered_stop_ids': orderedStopIds,
    if (routeWaypoints != null) 'route_waypoints': routeWaypoints,
    'dispatched_at': dispatchedAt?.toUtc().toIso8601String(),
    'created_at': createdAt.toUtc().toIso8601String(),
    'updated_at': updatedAt?.toUtc().toIso8601String(),
  };

  DispatchPlanModel copyWith({String? planStatus}) => DispatchPlanModel(
    planId: planId,
    routeCode: routeCode,
    tenantId: tenantId,
    planStatus: planStatus ?? this.planStatus,
    driverId: driverId,
    totalDistanceKm: totalDistanceKm,
    estimatedDurationMinutes: estimatedDurationMinutes,
    triggerType: triggerType,
    orderCount: orderCount,
    orderedStopIds: orderedStopIds,
    routeWaypoints: routeWaypoints,
    dispatchedAt: dispatchedAt,
    createdAt: createdAt,
    updatedAt: updatedAt,
  );

  Iterable<Map> get _waypoints {
    try {
      final body = jsonDecode(routeWaypoints ?? '[]');
      return body is List ? body.whereType<Map>() : const [];
    } on FormatException {
      return const [];
    }
  }

  List<List<LatLng>> get roadSegments => [
    for (final waypoint in _waypoints)
      if (waypoint['inbound_polyline'] case final String encoded)
        if (PolylineDecoder.decode(encoded) case final points
            when points.length > 1)
          points,
  ];

  DateTime? arrivalFor(String orderId) {
    final waypoint = _waypoints
        .where((point) => point['stop_id'] == orderId)
        .firstOrNull;
    final minutes = waypoint?['estimated_arrival_minutes'];
    if (dispatchedAt == null ||
        minutes is! num ||
        !minutes.isFinite ||
        minutes < 0) {
      return null;
    }
    return dispatchedAt!.add(Duration(seconds: (minutes * 60).round()));
  }

  static DateTime? _parseDate(dynamic value) {
    if (value == null) return null;
    if (value is String && value.isNotEmpty) {
      return DateTime.tryParse(value);
    }
    return null;
  }
}
