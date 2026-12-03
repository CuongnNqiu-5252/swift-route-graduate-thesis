import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Persists which delivery sheet triggered the Android system camera so that
/// if Android kills MainActivity under memory pressure (common on Xiaomi/MIUI),
/// the captured photo can be restored via `ImagePicker.retrieveLostData()`.
class PendingCameraCapture {
  const PendingCameraCapture({required this.kind, required this.orderId});

  static const String kindPod = 'pod';
  static const String kindIncident = 'incident';

  static const String _storageKey = 'pending_camera_capture_v1';
  static const FlutterSecureStorage _storage = FlutterSecureStorage();

  final String kind;
  final String orderId;

  static Future<void> save({
    required String kind,
    required String orderId,
  }) async {
    try {
      await _storage.write(
        key: _storageKey,
        value: jsonEncode({'kind': kind, 'order_id': orderId}),
      );
    } catch (_) {
      // Best-effort persistence; never block camera launch.
    }
  }

  static Future<PendingCameraCapture?> take() async {
    try {
      final raw = await _storage.read(key: _storageKey);
      await _storage.delete(key: _storageKey);
      if (raw == null || raw.isEmpty) return null;
      final map = jsonDecode(raw) as Map<String, dynamic>;
      final kind = map['kind'] as String?;
      final orderId = map['order_id'] as String?;
      if (kind == null || orderId == null || orderId.isEmpty) return null;
      return PendingCameraCapture(kind: kind, orderId: orderId);
    } catch (_) {
      return null;
    }
  }

  static Future<void> clear() async {
    try {
      await _storage.delete(key: _storageKey);
    } catch (_) {}
  }
}
