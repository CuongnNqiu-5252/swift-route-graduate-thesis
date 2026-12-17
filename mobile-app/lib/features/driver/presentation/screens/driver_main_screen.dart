// features/driver/presentation/screens/driver_main_screen.dart

import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:swiftroute_app/core/network/dio.dart';
import 'package:swiftroute_app/core/offline/offline_conflict_sheet.dart';
import 'package:swiftroute_app/core/offline/offline_sync_controller.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/core/utils/location_helper.dart';
import 'package:swiftroute_app/core/widgets/field_ops_widgets.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/application/driver_push_notifications.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/data/pending_camera_capture.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_earnings_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_home_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_map_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_profile_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_delivery_pod_sheet.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_incident_sheet.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';
import 'package:swiftroute_app/presentation/providers/auth_provider.dart';

/// Operational shell for SwiftRoute Driver:
/// Đơn hàng · Bản đồ · Thu nhập · Tài khoản
class DriverMainScreen extends ConsumerStatefulWidget {
  const DriverMainScreen({super.key, required this.userId});

  final String userId;

  @override
  ConsumerState<DriverMainScreen> createState() => _DriverMainScreenState();
}

class _DriverMainScreenState extends ConsumerState<DriverMainScreen>
    with WidgetsBindingObserver {
  int _currentIndex = 0;
  StreamSubscription<Position>? _locationSub;
  Timer? _locationRetryTimer;
  bool? _trackingActiveDelivery;
  bool _isForeground = true;
  int _trackingEpoch = 0;
  DateTime? _lastLocationSentAt;
  bool _locationRequestInFlight = false;
  int _locationFailures = 0;
  int _locationSequence = DateTime.now().millisecondsSinceEpoch;
  late final DriverPushNotifications _pushNotifications;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _pushNotifications = DriverPushNotifications(
      dio: ref.read(dioProvider),
      userId: widget.userId,
      onAssignment: _onAssignment,
    );
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(_pushNotifications.refresh(requestPermission: !kIsWeb));
      }
    });
    Future.microtask(() async {
      await ref.read(authProvider.notifier).getCurrentUser();
      await ref.read(driverProvider.notifier).refreshProfile();
      await ref.read(driverOrdersProvider.notifier).refreshOrders();
      await _recoverLostCameraCapture();
      await ref.read(offlineSyncProvider.notifier).synchronize();
      _reconcileLocationTracking();
    });
  }

  Future<void> _recoverLostCameraCapture() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android || !mounted) {
      return;
    }
    try {
      final response = await ImagePicker().retrieveLostData();
      final pending = await PendingCameraCapture.take();
      final lostFile = response.file ?? response.files?.firstOrNull;
      if (response.isEmpty || lostFile == null || pending == null || !mounted) {
        return;
      }
      final orders = ref.read(driverOrdersProvider).asData?.value ?? const [];
      OrderModel? order;
      for (final item in orders) {
        if (item.id == pending.orderId) {
          order = item;
          break;
        }
      }
      if (order == null || !mounted) return;
      if (pending.kind == PendingCameraCapture.kindPod) {
        await DriverDeliveryPodSheet.show(
          context,
          order,
          initialPhoto: lostFile,
        );
      } else if (pending.kind == PendingCameraCapture.kindIncident) {
        await DriverIncidentSheet.show(
          context,
          order,
          initialPhoto: lostFile,
        );
      }
    } catch (_) {
      // Ignore lost-data recovery errors to avoid blocking startup.
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      _isForeground = true;
      unawaited(ref.read(authProvider.notifier).getCurrentUser());
      unawaited(ref.read(driverOrdersProvider.notifier).refreshOrders());
      unawaited(ref.read(driverDispatchPlansProvider.notifier).refresh());
      unawaited(ref.read(driverNotificationsProvider.notifier).refresh());
      unawaited(_pushNotifications.refresh());
      _reconcileLocationTracking();
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        state == AppLifecycleState.detached) {
      _isForeground = false;
    }
  }

  void _onAssignment(RemoteNotification? notification, bool opened) {
    if (!mounted) return;
    unawaited(ref.read(driverOrdersProvider.notifier).refreshOrders());
    unawaited(ref.read(driverDispatchPlansProvider.notifier).refresh());
    unawaited(ref.read(driverNotificationsProvider.notifier).refresh());

    if (opened) {
      _openOrders();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(notification?.body ?? 'Bạn có đơn giao mới.'),
          action: SnackBarAction(label: 'Xem đơn', onPressed: _openOrders),
        ),
      );
    }
  }

  void _openOrders() {
    if (!mounted) return;
    Navigator.of(context).popUntil((route) => route.isFirst);
    if (_currentIndex != 0) setState(() => _currentIndex = 0);
  }

  void _selectTab(int index) {
    if (index == _currentIndex) return;
    setState(() => _currentIndex = index);
    if (index == 0 || index == 1) {
      unawaited(ref.read(driverOrdersProvider.notifier).refreshOrders());
      unawaited(ref.read(driverDispatchPlansProvider.notifier).refresh());
    }
  }

  bool _hasActiveDeliveryTask() {
    final tasks =
        ref.read(driverOrdersProvider).valueOrNull ?? const <OrderModel>[];
    return tasks.any(
      (order) => order.deliveryTaskStatus == DeliveryTaskStatus.outForDelivery,
    );
  }

  void _reconcileLocationTracking({bool forceRestart = false}) {
    if (!mounted) return;
    final driver = ref.read(driverProvider).valueOrNull;
    if (driver == null || !driver.isAvailable) {
      _stopLocationTracking();
      return;
    }
    final activeDelivery = _hasActiveDeliveryTask();
    // Avoid restarting an active Android Foreground Service while backgrounded
    // (Android 12+ throws ForegroundServiceStartNotAllowedException). The
    // running stream stays alive and adapts its report interval dynamically.
    if (!_isForeground && _locationSub != null) {
      return;
    }
    if (!forceRestart &&
        _locationSub != null &&
        _trackingActiveDelivery == activeDelivery) {
      return;
    }
    if (!_isForeground) {
      return;
    }
    unawaited(_startLocationStream(activeDelivery: activeDelivery));
  }

  void _stopLocationTracking() {
    _trackingEpoch++;
    _locationRetryTimer?.cancel();
    _locationRetryTimer = null;
    unawaited(_locationSub?.cancel());
    _locationSub = null;
    _trackingActiveDelivery = null;
  }

  Future<void> _startLocationStream({required bool activeDelivery}) async {
    final epoch = ++_trackingEpoch;
    _locationRetryTimer?.cancel();
    _locationRetryTimer = null;
    await _locationSub?.cancel();
    _locationSub = null;
    _trackingActiveDelivery = null;

    if (!mounted || epoch != _trackingEpoch) return;
    final hasPermission = await LocationHelper.ensurePermission();
    if (!mounted || epoch != _trackingEpoch) return;
    if (!hasPermission) {
      setState(() => _locationFailures++);
      _scheduleTrackingRetry(epoch);
      return;
    }

    try {
      _trackingActiveDelivery = activeDelivery;
      _locationSub = LocationHelper.positionStream(
        activeDelivery: activeDelivery,
      ).listen(
        (position) {
          if (epoch != _trackingEpoch || !mounted) return;
          unawaited(_handleStreamPosition(position));
        },
        onError: (Object _) {
          if (epoch != _trackingEpoch || !mounted) return;
          unawaited(_locationSub?.cancel());
          _locationSub = null;
          _trackingActiveDelivery = null;
          setState(() => _locationFailures++);
          _scheduleTrackingRetry(epoch);
        },
      );
      unawaited(_syncLocationOnce());
    } catch (_) {
      if (epoch != _trackingEpoch || !mounted) return;
      _trackingActiveDelivery = null;
      setState(() => _locationFailures++);
      _scheduleTrackingRetry(epoch);
    }
  }

  void _scheduleTrackingRetry(int epoch) {
    _locationRetryTimer?.cancel();
    _locationRetryTimer = Timer(const Duration(seconds: 15), () {
      if (mounted && epoch == _trackingEpoch) {
        _reconcileLocationTracking(forceRestart: true);
      }
    });
  }

  Future<void> _handleStreamPosition(Position position) async {
    if (!mounted) return;
    ref.read(driverPositionProvider.notifier).updateFromGps(position);

    final minInterval = _hasActiveDeliveryTask()
        ? const Duration(seconds: 4)
        : const Duration(seconds: 25);
    final lastSent = _lastLocationSentAt;
    if (_locationRequestInFlight ||
        (lastSent != null && DateTime.now().difference(lastSent) < minInterval)) {
      return;
    }
    await _reportPosition(position);
  }

  Future<void> _syncLocationOnce() async {
    final driver = ref.read(driverProvider).valueOrNull;
    if (!mounted || _locationRequestInFlight || driver == null || !driver.isAvailable) {
      return;
    }
    try {
      final position = await LocationHelper.getCurrentPosition();
      if (position == null || !mounted) return;
      ref.read(driverPositionProvider.notifier).updateFromGps(position);
      await _reportPosition(position);
    } catch (_) {
      if (mounted) {
        setState(() => _locationFailures++);
      }
    }
  }

  Future<void> _reportPosition(Position position) async {
    final driver = ref.read(driverProvider).valueOrNull;
    if (!mounted || _locationRequestInFlight || driver == null || !driver.isAvailable) {
      return;
    }
    _locationRequestInFlight = true;
    try {
      final nowSequence = DateTime.now().millisecondsSinceEpoch;
      _locationSequence = nowSequence > _locationSequence
          ? nowSequence
          : _locationSequence + 1;
      final ok = await ref
          .read(driverProvider.notifier)
          .reportLocation(
            lat: position.latitude,
            lng: position.longitude,
            accuracyM: position.accuracy < 0 ? 0 : position.accuracy,
            speedMps: position.speed < 0 ? 0 : position.speed,
            bearing: position.heading < 0 ? 0 : position.heading,
            recordedAt: position.timestamp,
            sequence: _locationSequence,
          );
      if (!ok) throw StateError('Không đồng bộ được vị trí');
      _lastLocationSentAt = DateTime.now();
      if (mounted && _locationFailures > 0) {
        setState(() => _locationFailures = 0);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _locationFailures++);
      }
    } finally {
      _locationRequestInFlight = false;
    }
  }

  Future<void> _resolveSyncConflicts() async {
    final controller = ref.read(offlineSyncProvider.notifier);
    final conflicts = await controller.conflictedActions();
    if (!mounted || conflicts.isEmpty) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => FractionallySizedBox(
        heightFactor: 0.86,
        child: OfflineConflictSheet(
          conflicts: conflicts,
          onAcceptServerState: controller.acceptServerState,
          onEscalate: (actionId, note) =>
              controller.escalateConflict(actionId, driverNote: note),
        ),
      ),
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _stopLocationTracking();
    _pushNotifications.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(authProvider, (previous, next) {
      if (!next.isAuthenticated) {
        _stopLocationTracking();
        if (Navigator.of(context).canPop()) {
          Navigator.of(context).popUntil((route) => route.isFirst);
        }
      }
    });
    ref.listen(driverProvider, (previous, next) {
      if (previous?.valueOrNull?.isAvailable != next.valueOrNull?.isAvailable) {
        _reconcileLocationTracking();
      }
    });
    ref.listen(driverOrdersProvider, (previous, next) {
      _reconcileLocationTracking();
    });

    final syncState = ref.watch(offlineSyncProvider);

    return Scaffold(
      body: Column(
        children: [
          SafeArea(
            bottom: false,
            top: _locationFailures >= 3,
            child: GpsSyncBanner(
              hasLocationIssue: _locationFailures >= 3,
              pendingActions: syncState.pending,
              conflicts: syncState.conflicts,
              isSyncing: syncState.isSyncing,
              onResolveConflicts: _resolveSyncConflicts,
              onRetry: () {
                unawaited(ref.read(offlineSyncProvider.notifier).synchronize());
                _reconcileLocationTracking(forceRestart: true);
              },
            ),
          ),
          Expanded(
            child: IndexedStack(
              index: _currentIndex,
              children: [
                DriverHomeTab(
                  onNavigateToEarnings: () => _selectTab(2),
                  onNavigateToProfile: () => _selectTab(3),
                  onOpenNotifications: kIsWeb
                      ? () => unawaited(
                          _pushNotifications.refresh(requestPermission: true),
                        )
                      : null,
                ),
                if (_currentIndex == 1)
                  const DriverMapTab()
                else
                  const SizedBox.shrink(),
                const DriverEarningsTab(),
                const DriverProfileTab(),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: AppColors.divider)),
        ),
        child: NavigationBar(
          selectedIndex: _currentIndex,
          onDestinationSelected: _selectTab,
          destinations: const [
            NavigationDestination(
              icon: Icon(Icons.local_shipping_outlined),
              selectedIcon: Icon(Icons.local_shipping_rounded),
              label: 'Đơn hàng',
            ),
            NavigationDestination(
              icon: Icon(Icons.map_outlined),
              selectedIcon: Icon(Icons.map_rounded),
              label: 'Bản đồ',
            ),
            NavigationDestination(
              icon: Icon(Icons.receipt_long_outlined),
              selectedIcon: Icon(Icons.receipt_long_rounded),
              label: 'Thu nhập',
            ),
            NavigationDestination(
              icon: Icon(Icons.person_outline_rounded),
              selectedIcon: Icon(Icons.person_rounded),
              label: 'Tài khoản',
            ),
          ],
        ),
      ),
    );
  }
}
