import 'dart:async';

import 'package:dio/dio.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:swiftroute_app/core/network/dio.dart';
import 'package:swiftroute_app/firebase_options.dart';

class DriverPushNotifications {
  DriverPushNotifications({
    required this.dio,
    required this.userId,
    required this.onAssignment,
  });

  final Dio dio;
  final String userId;
  final void Function(RemoteNotification? notification, bool opened)
  onAssignment;

  static const _webVapidKey = String.fromEnvironment('FIREBASE_WEB_VAPID_KEY');
  static const _timeout = Duration(seconds: 10);
  static const _refreshInterval = Duration(days: 1);

  final _subscriptions = <StreamSubscription<dynamic>>[];
  FirebaseMessaging? _messaging;
  String? _installationId;
  DateTime? _lastSync;
  bool _disposed = false;
  bool _canReceive = false;
  bool _registering = false;
  bool _syncing = false;

  static bool get _supported => kIsWeb
      ? _webVapidKey.isNotEmpty
      : defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS;

  Future<void> refresh({bool requestPermission = false}) async {
    if (!_supported || _disposed || _registering) return;
    _registering = true;
    try {
      if (_messaging == null) {
        if (Firebase.apps.isEmpty) {
          await Firebase.initializeApp(
            options: DefaultFirebaseOptions.currentPlatform,
          ).timeout(_timeout);
        }
        if (_disposed) return;
        final messaging = FirebaseMessaging.instance;
        if (!await messaging.isSupported() || _disposed) return;
        _messaging = messaging;
        _subscriptions.addAll([
          FirebaseMessaging.onMessage.listen((message) => _receive(message)),
          FirebaseMessaging.onMessageOpenedApp.listen(
            (message) => _receive(message, opened: true),
          ),
          messaging.onRegistered.listen((id) {
            if (_installationId != id) _lastSync = null;
            _installationId = id;
            unawaited(_syncInstallation());
          }),
        ]);
        unawaited(_readInitialMessage(messaging));
      }

      final messaging = _messaging!;
      final settings = requestPermission
          ? await messaging.requestPermission()
          : await messaging.getNotificationSettings();
      _canReceive =
          settings.authorizationStatus == AuthorizationStatus.authorized ||
          settings.authorizationStatus == AuthorizationStatus.provisional;
      if (_disposed || !_canReceive) return;
      if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
        if (!await _waitForApnsToken(messaging) || _disposed) return;
      }
      await messaging
          .register(vapidKey: kIsWeb ? _webVapidKey : null)
          .timeout(_timeout);
      await _syncInstallation();
    } catch (_) {
      debugPrint('Không thể đăng ký thông báo đơn hàng.');
    } finally {
      _registering = false;
    }
  }

  Future<bool> _waitForApnsToken(FirebaseMessaging messaging) async {
    for (var attempt = 0; attempt < 5 && !_disposed; attempt++) {
      if (await messaging.getAPNSToken() != null) return true;
      await Future<void>.delayed(const Duration(milliseconds: 500));
    }
    return false;
  }

  Future<void> _syncInstallation() async {
    final id = _installationId;
    final lastSync = _lastSync;
    if (_disposed ||
        !_canReceive ||
        _syncing ||
        id == null ||
        (lastSync != null &&
            DateTime.now().difference(lastSync) < _refreshInterval)) {
      return;
    }
    _syncing = true;
    try {
      await dio.put<void>(
        driverPushRegistrationPath,
        data: {'installation_id': id},
      );
      if (_installationId == id) _lastSync = DateTime.now();
    } catch (_) {
      debugPrint('Không thể đồng bộ đăng ký thông báo đơn hàng.');
    } finally {
      _syncing = false;
      if (_installationId != id) unawaited(_syncInstallation());
    }
  }

  Future<void> _readInitialMessage(FirebaseMessaging messaging) async {
    try {
      final message = await messaging.getInitialMessage();
      if (message != null) _receive(message, opened: true);
    } catch (_) {
      debugPrint('Không thể đọc thông báo mở ứng dụng.');
    }
  }

  void _receive(RemoteMessage message, {bool opened = false}) {
    if (!_disposed &&
        message.data['type'] == 'driver_assignment' &&
        message.data['user_id'] == userId) {
      onAssignment(message.notification, opened);
    }
  }

  static Future<void> unregister(Dio dio) async {
    if (!_supported) return;
    try {
      await dio.delete<void>(driverPushRegistrationPath).timeout(_timeout);
    } catch (_) {
      // If the server could not clear the registration, try Firebase directly.
      try {
        if (Firebase.apps.isNotEmpty) {
          await FirebaseMessaging.instance.unregister().timeout(_timeout);
        }
      } catch (_) {
        debugPrint('Không thể hủy đăng ký thông báo đơn hàng.');
      }
    }
  }

  void dispose() {
    _disposed = true;
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
  }
}
