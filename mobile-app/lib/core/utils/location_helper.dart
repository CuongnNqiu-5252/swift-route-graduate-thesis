// core/utils/location_helper.dart

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';

/// Helper to request GPS permissions and retrieve the device's real-time position.
class LocationHelper {
  const LocationHelper._();

  /// Checks and requests location permission.
  /// Returns `true` if permission is granted, `false` otherwise.
  static Future<bool> ensurePermission() async {
    final serviceEnabled = await Geolocator.isLocationServiceEnabled();
    if (!serviceEnabled) {
      debugPrint('[LocationHelper] Location service is disabled on device.');
      return false;
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied) {
        debugPrint('[LocationHelper] User denied location permission.');
        return false;
      }
    }

    if (permission == LocationPermission.deniedForever) {
      debugPrint('[LocationHelper] Location permission permanently denied.');
      return false;
    }

    return true;
  }

  /// Retrieves the current GPS position of the device.
  /// Returns `null` if permission was not granted or service was unavailable.
  static Future<Position?> getCurrentPosition() async {
    try {
      final hasPermission = await ensurePermission();
      if (!hasPermission) return null;

      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
    } catch (e) {
      debugPrint('[LocationHelper] Failed to get location: $e');
      return null;
    }
  }

  /// Continuous GPS stream configured with an Android Foreground Service
  /// notification (and iOS background location updates) so location sync keeps
  /// running while the driver minimizes the app or locks the screen.
  static Stream<Position> positionStream({required bool activeDelivery}) {
    final LocationSettings settings;
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      settings = AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
        intervalDuration: activeDelivery
            ? const Duration(seconds: 5)
            : const Duration(seconds: 25),
        foregroundNotificationConfig: ForegroundNotificationConfig(
          notificationTitle: activeDelivery
              ? 'SwiftRoute · Đang giao hàng'
              : 'SwiftRoute · Đang trực tuyến',
          notificationText: activeDelivery
              ? 'Đang cập nhật vị trí giao hàng theo thời gian thực'
              : 'Đang đồng bộ vị trí với điều phối viên',
          notificationChannelName: 'Theo dõi vị trí giao hàng',
          enableWakeLock: true,
          enableWifiLock: true,
          setOngoing: true,
        ),
      );
    } else if (!kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.iOS ||
            defaultTargetPlatform == TargetPlatform.macOS)) {
      settings = AppleSettings(
        accuracy: LocationAccuracy.high,
        activityType: ActivityType.automotiveNavigation,
        distanceFilter: activeDelivery ? 5 : 15,
        pauseLocationUpdatesAutomatically: false,
        showBackgroundLocationIndicator: true,
        allowBackgroundLocationUpdates: true,
      );
    } else {
      settings = const LocationSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
      );
    }
    return Geolocator.getPositionStream(locationSettings: settings);
  }

  /// Calculates straight-line distance in kilometers between two GPS coordinates.
  static double distanceBetweenKm(
    double startLat,
    double startLng,
    double endLat,
    double endLng,
  ) {
    final distanceMeters = Geolocator.distanceBetween(
      startLat,
      startLng,
      endLat,
      endLng,
    );
    return distanceMeters / 1000.0;
  }
}
