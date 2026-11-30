import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/utils/polyline_decoder.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/dispatch_plan_model.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';
import 'package:swiftroute_app/presentation/providers/auth_provider.dart';

final driverPositionProvider = StateProvider<LatLng?>((ref) {
  ref.watch(currentUserProvider.select((user) => user?.id));
  return null;
});

final driverMapPositionProvider = Provider<LatLng?>((ref) {
  final position = ref.watch(driverPositionProvider);
  final driver = ref.watch(driverProvider).valueOrNull;
  return position ??
      DriverRouteWork.coordinates(driver?.currentLat, driver?.currentLng);
});

final driverStopOverridesProvider = StateProvider<Map<String, String>>((ref) {
  ref.watch(currentUserProvider.select((user) => user?.id));
  return const {};
});

final driverRouteWorkProvider = Provider<DriverRouteWork>((ref) {
  return DriverRouteWork(
    plans: ref.watch(driverDispatchPlansProvider).valueOrNull ?? const [],
    orders: ref.watch(driverOrdersProvider).valueOrNull ?? const [],
    overrides: ref.watch(driverStopOverridesProvider),
  );
});

class DriverRouteWork {
  DriverRouteWork({
    required this.plans,
    required this.orders,
    required this.overrides,
  }) : _deliveriesById = {
         for (final order in orders)
           if (!order.isReturnTask) order.id: order,
       };

  final List<DispatchPlanModel> plans;
  final List<OrderModel> orders;
  final Map<String, OrderModel> _deliveriesById;
  final Map<String, String> overrides;

  DispatchPlanModel? get currentPlan =>
      plans.where((plan) => _selectedFor(plan) != null).firstOrNull ??
      plans.where((plan) => stopsFor(plan).any(canDeliver)).firstOrNull ??
      plans.firstOrNull;

  OrderModel? get activeStop => activeFor(currentPlan) ?? activeFor(null);

  DispatchPlanModel? planFor(String orderId) =>
      plans.where((plan) => plan.orderedStopIds.contains(orderId)).firstOrNull;

  List<OrderModel> stopsFor(DispatchPlanModel plan) => plan.orderedStopIds
      .map((id) => _deliveriesById[id])
      .whereType<OrderModel>()
      .toList();

  OrderModel? latestFor(OrderModel order) => orders
      .where(
        (candidate) =>
            candidate.id == order.id &&
            candidate.deliveryTaskType == order.deliveryTaskType &&
            (order.deliveryTaskId == null ||
                candidate.deliveryTaskId == order.deliveryTaskId),
      )
      .firstOrNull;

  List<OrderModel> get orderedOrders => [
    ...{for (final plan in plans) ...stopsFor(plan)},
    ...orders.where((order) => order.isReturnTask || planFor(order.id) == null),
  ];

  OrderModel? activeFor(DispatchPlanModel? plan) {
    if (plan == null) {
      return orders
          .where((order) => canDeliver(order) && planFor(order.id) == null)
          .firstOrNull;
    }
    return _selectedFor(plan) ?? stopsFor(plan).where(canDeliver).firstOrNull;
  }

  OrderModel? _selectedFor(DispatchPlanModel plan) {
    final id = overrides[plan.planId];
    final order = _deliveriesById[id];
    return order != null &&
            plan.orderedStopIds.contains(id) &&
            canDeliver(order)
        ? order
        : null;
  }

  static bool canDeliver(OrderModel order) =>
      !order.isReturnTask &&
      order.deliveryTaskStatus == DeliveryTaskStatus.outForDelivery;

  static LatLng? stopPosition(OrderModel order) => order.isReturnTask
      ? coordinates(order.pickupLat, order.pickupLng)
      : coordinates(order.deliveryLat, order.deliveryLng);

  static LatLng? coordinates(double? lat, double? lng) {
    if (lat == null ||
        lng == null ||
        !lat.isFinite ||
        !lng.isFinite ||
        lat.abs() > 90 ||
        lng.abs() > 180 ||
        (lat == 0 && lng == 0)) {
      return null;
    }
    return LatLng(lat, lng);
  }
}
