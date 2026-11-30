// features/order/data/datasources/order_remote_data_source.dart

import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/network/dio.dart';
import 'package:swiftroute_app/core/offline/offline_action.dart';
import 'package:swiftroute_app/core/offline/offline_sync_controller.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';
import 'package:swiftroute_app/features/driver/data/models/delivery_confirmation_evidence.dart';
import 'package:swiftroute_app/features/driver/data/models/delivery_proof_config_model.dart';
import 'package:swiftroute_app/features/driver/data/models/dispatch_plan_model.dart';

class OrderRemoteDataSource {
  final Dio _dio;
  final OfflineSyncController _offline;

  OrderRemoteDataSource(this._dio, this._offline);

  static const _ordersCacheKey = 'driver.assigned_orders.v1';
  static const _plansCacheKey = 'driver.dispatch_plans.v1';
  static const _proofConfigCacheKey = 'driver.delivery_proof_config.v1';

  bool _isTransient(Object error) =>
      error is DioException &&
      (error.response == null ||
          (error.response?.statusCode ?? 0) >= 500 ||
          error.response?.statusCode == 408 ||
          error.response?.statusCode == 429);

  Future<void> _queue({
    required OfflineActionType type,
    required String method,
    required String path,
    required Map<String, dynamic> body,
    String? entityId,
  }) => _offline.queue(
    OfflineAction.create(
      type: type,
      method: method,
      path: path,
      entityId: entityId,
      body: body,
    ),
  );

  Future<void> _cacheOrders(List<OrderModel> orders) => _offline.putCache(
    _ordersCacheKey,
    jsonEncode(orders.map((order) => order.toJson()).toList()),
  );

  Future<List<OrderModel>> _cachedOrders() async {
    final raw = await _offline.getCache(_ordersCacheKey);
    if (raw == null) return [];
    final decoded = jsonDecode(raw);
    return decoded is List
        ? decoded
              .whereType<Map>()
              .map(
                (item) => OrderModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : [];
  }

  Future<void> _cachePlans(List<DispatchPlanModel> plans) => _offline.putCache(
    _plansCacheKey,
    jsonEncode(plans.map((plan) => plan.toJson()).toList()),
  );

  Future<List<DispatchPlanModel>> _cachedPlans() async {
    final raw = await _offline.getCache(_plansCacheKey);
    if (raw == null) return [];
    final decoded = jsonDecode(raw);
    return decoded is List
        ? decoded
              .whereType<Map>()
              .map(
                (item) =>
                    DispatchPlanModel.fromJson(Map<String, dynamic>.from(item)),
              )
              .toList()
        : [];
  }

  /// Returns the active route stops assigned to the authenticated driver.
  /// The gateway derives the driver's identity from the bearer token.
  Future<List<OrderModel>> getAssignedDriverOrders() async {
    try {
      final tasksResponse = await _dio.get(
        '/delivery-tasks/mine',
        queryParameters: {'include_completed': true},
      );
      final tasksData = tasksResponse.data;
      final taskList = tasksData is List
          ? tasksData
          : (tasksData is Map && tasksData['data'] is List
                ? tasksData['data'] as List
                : <dynamic>[]);
      final orders = taskList
          .whereType<Map>()
          .map((rawTask) {
            final task = Map<String, dynamic>.from(rawTask);
            final rawOrder = task['order'];
            if (rawOrder is! Map) return null;
            return OrderModel.fromJson(
              Map<String, dynamic>.from(rawOrder),
            ).copyWith(
              deliveryTaskId:
                  task['task_id'] as String? ?? task['taskId'] as String?,
              deliveryTaskType:
                  task['task_type'] as String? ??
                  task['taskType'] as String? ??
                  'DELIVERY',
              deliveryTaskStatus: DeliveryTaskStatus.fromString(
                task['status'] as String?,
              ),
            );
          })
          .whereType<OrderModel>()
          .toList();
      await _cacheOrders(orders);
      unawaited(_offline.synchronize());
      return orders;
    } catch (e, stack) {
      debugPrint(
        '[OrderRemoteDataSource] getAssignedDriverOrders error: $e\n$stack',
      );
      return _cachedOrders();
    }
  }

  Future<void> updateDeliveryTaskStatus({
    required String taskId,
    required DeliveryTaskStatus status,
    String? failureReason,
    String? notes,
    String? proofUrl,
    DeliveryConfirmationEvidence? deliveryProof,
  }) async {
    final body = <String, dynamic>{
      'status': status.serverValue,
      if (failureReason != null && failureReason.isNotEmpty)
        'failure_reason': failureReason,
      if (notes != null && notes.isNotEmpty) 'notes': notes,
      if (proofUrl != null && proofUrl.isNotEmpty) 'proof_url': proofUrl,
      if (deliveryProof != null) 'delivery_proof': deliveryProof.toJson(),
    };
    try {
      final data = _withSignature(body, deliveryProof?.signaturePng);
      await _dio.patch(
        '/delivery-tasks/$taskId',
        data: data,
        options: data is FormData
            ? Options(contentType: 'multipart/form-data')
            : null,
      );
    } catch (error) {
      if (deliveryProof != null || !_isTransient(error)) rethrow;
      await _queue(
        type: OfflineActionType.deliveryTaskUpdate,
        method: 'PATCH',
        path: '/delivery-tasks/$taskId',
        body: body,
      );
    }
  }

  Object _withSignature(Map<String, dynamic> body, Uint8List? png) {
    if (png == null) return body;
    return FormData.fromMap({
      'request': MultipartFile.fromString(
        jsonEncode(body),
        contentType: DioMediaType.parse('application/json'),
      ),
      'signature': MultipartFile.fromBytes(
        png,
        filename: 'signature.png',
        contentType: DioMediaType.parse('image/png'),
      ),
    });
  }

  /// Fetches active DISPATCHED route plans assigned to the authenticated driver.
  Future<List<DispatchPlanModel>> getDriverDispatchPlans() async {
    try {
      final response = await _dio.get('/orders/dispatch/driver-plans');
      final resData = response.data;
      final rawList = (resData is Map && resData['data'] is List)
          ? resData['data'] as List
          : (resData is List ? resData : <dynamic>[]);
      final plans = rawList
          .whereType<Map>()
          .map(
            (item) =>
                DispatchPlanModel.fromJson(Map<String, dynamic>.from(item)),
          )
          .toList();
      await _cachePlans(plans);
      unawaited(_offline.synchronize());
      return plans;
    } catch (e) {
      debugPrint('[OrderRemoteDataSource] getDriverDispatchPlans error: $e');
      return _cachedPlans();
    }
  }

  /// Uploads an evidence or POD photo to Cloudinary via the backend.
  Future<String> uploadEvidenceImage({
    required List<int> bytes,
    required String fileName,
    String folder = 'evidence',
  }) async {
    final formData = FormData.fromMap({
      'file': MultipartFile.fromBytes(bytes, filename: fileName),
      'folder': folder,
    });
    final response = await _dio.post(
      '/uploads/image',
      data: formData,
      options: Options(contentType: 'multipart/form-data'),
    );
    final resData = response.data;
    final map = (resData is Map && resData['data'] is Map)
        ? resData['data'] as Map
        : (resData is Map ? resData : <String, dynamic>{});
    final url = map['url']?.toString();
    if (url == null || url.isEmpty) {
      throw StateError('Máy chủ không trả về URL bằng chứng hợp lệ');
    }
    return url;
  }

  /// Reports a failed delivery stop with reason, optional note, and photo evidence.
  Future<Map<String, dynamic>> reportOperationalIncident({
    String? orderId,
    String? planId,
    required String incidentType,
    String? notes,
    List<String>? evidenceUrls,
    DeliveryConfirmationEvidence? deliveryProof,
  }) async {
    final payload = <String, dynamic>{'incident_type': incidentType};
    if (orderId != null) payload['order_id'] = orderId;
    if (planId != null) payload['dispatch_plan_id'] = planId;
    if (notes != null && notes.isNotEmpty) payload['notes'] = notes;
    if (evidenceUrls != null && evidenceUrls.isNotEmpty) {
      payload['evidence_urls'] = evidenceUrls;
    }
    if (deliveryProof != null) {
      payload['delivery_proof'] = deliveryProof.toJson();
    }

    Response<dynamic> response;
    try {
      final data = _withSignature(payload, deliveryProof?.signaturePng);
      response = await _dio.post(
        '/operations/incidents',
        data: data,
        options: data is FormData
            ? Options(contentType: 'multipart/form-data')
            : null,
      );
    } catch (error) {
      if (deliveryProof != null || !_isTransient(error)) rethrow;
      await _queue(
        type: OfflineActionType.incident,
        method: 'POST',
        path: '/operations/incidents',
        entityId: orderId ?? planId,
        body: payload,
      );
      return {'offline_queued': true};
    }
    final resData = response.data;
    final map = (resData is Map && resData['data'] is Map)
        ? resData['data'] as Map
        : (resData is Map ? resData : <String, dynamic>{});
    return Map<String, dynamic>.from(map);
  }

  /// Fetches the tenant's Proof of Delivery configuration.
  /// Caches the last known policy locally so offline/poor-network stops still enforce it.
  Future<DeliveryProofConfigModel> getDeliveryProofConfig(
    String tenantId,
  ) async {
    final cacheKey = tenantId.isEmpty
        ? null
        : '$_proofConfigCacheKey.$tenantId';
    try {
      final response = await _dio.get(
        '/tenants/me/delivery-proof-config',
        options: tenantId.isEmpty
            ? null
            : Options(headers: {'X-Tenant-Id': tenantId}),
      );
      final resData = response.data;
      final rawMap = resData is Map && resData['data'] is Map
          ? Map<String, dynamic>.from(resData['data'] as Map)
          : (resData is Map
                ? Map<String, dynamic>.from(resData)
                : <String, dynamic>{});
      final config = DeliveryProofConfigModel.fromJson(rawMap);
      if (cacheKey != null) {
        await _offline.putCache(cacheKey, jsonEncode(config.toJson()));
      }
      return config;
    } catch (e) {
      if (cacheKey == null || !_isTransient(e)) rethrow;
      final cached = await _offline.getCache(cacheKey);
      if (cached != null) {
        try {
          final decoded = jsonDecode(cached);
          if (decoded is Map) {
            return DeliveryProofConfigModel.fromJson(
              Map<String, dynamic>.from(decoded),
            );
          }
        } catch (_) {}
      }
      rethrow;
    }
  }
}

/// Riverpod provider for OrderRemoteDataSource
final orderRemoteDataSourceProvider = Provider<OrderRemoteDataSource>((ref) {
  return OrderRemoteDataSource(
    ref.read(dioProvider),
    ref.read(offlineSyncProvider.notifier),
  );
});
