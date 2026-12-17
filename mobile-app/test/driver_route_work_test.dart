import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/data/models/dispatch_plan_model.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_model.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_map_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_plan_map.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_stop_detail_sheet.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';
import 'package:swiftroute_app/presentation/providers/auth_provider.dart';

void main() {
  test('Map keeps its last position when GPS accuracy is poor', () async {
    final container = ProviderContainer(
      overrides: [
        currentUserProvider.overrideWithValue(null),
        driverProvider.overrideWith(_TestDriver.new),
      ],
    );
    addTearDown(container.dispose);
    await container.read(driverProvider.future);

    Position fix(double latitude, double accuracy) => Position(
      latitude: latitude,
      longitude: 105.78,
      timestamp: DateTime.utc(2026),
      accuracy: accuracy,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );

    final gps = container.read(driverPositionProvider.notifier);
    expect(container.read(driverMapPositionProvider)?.latitude, 10.03);

    gps.updateFromGps(fix(10.04, 60));
    await container.read(driverProvider.notifier).refreshProfile();
    expect(container.read(driverMapPositionProvider)?.latitude, 10.03);

    gps.updateFromGps(fix(10.05, 30));
    gps.updateFromGps(fix(10.06, double.nan));
    expect(container.read(driverMapPositionProvider)?.latitude, 10.05);
  });

  final plan = DispatchPlanModel.fromJson({
    'plan_id': 'plan-1',
    'ordered_stop_ids': ['1', '2', '3'],
    'dispatched_at': '2026-11-30T08:00:00+07:00',
    'route_waypoints': [
      {
        'stop_id': '2',
        'inbound_polyline': '_p~iF~ps|U_ulLnnqC_mqNvxq\x60@',
        'estimated_arrival_minutes': 12,
      },
    ],
  });

  OrderModel order(String id, {bool done = false, bool isReturn = false}) =>
      OrderModel.fromJson({
        'id': id,
        'delivery_task_id': isReturn ? 'return-$id' : 'delivery-$id',
        'delivery_task_type': isReturn ? 'RETURN' : 'DELIVERY',
        'delivery_task_status': done ? 'COMPLETED' : 'OUT_FOR_DELIVERY',
        'external_order_code': 'Đơn $id',
        'delivery_address': 'Cần Thơ',
      });

  test(
    'Dispatch geometry and ETA survive serialization to the local cache',
    () {
      final cachedPlan = DispatchPlanModel.fromJson(plan.toJson());
      expect(cachedPlan.roadSegments.single.length, 3);
      expect(cachedPlan.arrivalFor('2'), DateTime.utc(2026, 11, 30, 1, 12));
      expect(cachedPlan.arrivalFor('3'), isNull);
    },
  );

  test(
    'A return task does not replace the same order on its delivery route',
    () {
      final delivery = order('2', done: true);
      final returnTask = order('2', isReturn: true);
      final work = DriverRouteWork(
        plans: [plan],
        orders: [delivery, returnTask],
        overrides: const {},
      );

      expect(work.stopsFor(plan), [delivery]);
      expect(work.orderedOrders, [delivery, returnTask]);
      expect(work.latestFor(returnTask), returnTask);
      expect(work.activeFor(plan), isNull);
    },
  );

  testWidgets(
    'A pending stop becomes active after override, then falls back to dispatch order',
    (tester) async {
      final first = order('1', done: true);
      final second = order('2');
      final third = order('3');
      final orders = StateProvider<List<OrderModel>>(
        (_) => [third, second, first],
      );
      final container = ProviderContainer(
        overrides: [
          driverStopOverridesProvider.overrideWith((_) => const {}),
          driverRouteWorkProvider.overrideWith(
            (ref) => DriverRouteWork(
              plans: [plan],
              orders: ref.watch(orders),
              overrides: ref.watch(driverStopOverridesProvider),
            ),
          ),
        ],
      );
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            home: Scaffold(
              body: Builder(
                builder: (context) {
                  return TextButton(
                    onPressed: () => DriverStopDetailSheet.show(
                      context,
                      order: third,
                      sequenceNumber: 3,
                    ),
                    child: const Text('Mở chi tiết'),
                  );
                },
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Mở chi tiết'));
      await tester.pumpAndSettle();

      expect(container.read(driverRouteWorkProvider).activeFor(plan)?.id, '2');
      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.text('Ghi đè'), findsOneWidget);
      expect(find.text('Xác nhận giao xong'), findsNothing);

      await tester.tap(find.text('Ghi đè'));
      await tester.pumpAndSettle();

      expect(container.read(driverRouteWorkProvider).activeFor(plan)?.id, '3');
      expect(find.text('Chỉ đường'), findsOneWidget);
      expect(find.text('Xác nhận giao xong'), findsOneWidget);

      container.read(orders.notifier).state = [
        order('3', done: true),
        second,
        first,
      ];
      await tester.pumpAndSettle();

      expect(container.read(driverRouteWorkProvider).activeFor(plan)?.id, '2');
      expect(find.text('Điểm 3 · Đã giao'), findsOneWidget);
      expect(find.text('Xác nhận giao xong'), findsNothing);
    },
  );

  testWidgets('A detail page has back navigation on a narrow screen', (
    tester,
  ) async {
    final stop = order('2');
    tester.view.physicalSize = const Size(320, 620);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          driverMapPositionProvider.overrideWithValue(null),
          driverRouteWorkProvider.overrideWithValue(
            DriverRouteWork(plans: [plan], orders: [stop], overrides: const {}),
          ),
        ],
        child: MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) {
                return TextButton(
                  onPressed: () => Navigator.of(context).push<void>(
                    MaterialPageRoute(
                      builder: (_) => DriverStopDetailsScreen(order: stop),
                    ),
                  ),
                  child: const Text('Đơn hàng'),
                );
              },
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Đơn hàng'));
    await tester.pumpAndSettle();
    expect(find.byType(BackButton), findsOneWidget);
    expect(find.text('Chỉ đường'), findsOneWidget);
    expect(find.text('Xác nhận giao xong'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.tap(find.byType(BackButton));
    await tester.pumpAndSettle();
    expect(find.byType(DriverStopDetailsScreen), findsNothing);
  });

  testWidgets('Swiping switches the selected map stop and its detail sheet', (
    tester,
  ) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          driverDispatchPlansProvider.overrideWith(() => _TestPlans(plan)),
          driverOrdersProvider.overrideWith(
            () => _TestOrders([order('1', done: true), order('2'), order('3')]),
          ),
          driverMapPositionProvider.overrideWithValue(null),
          driverStopOverridesProvider.overrideWith((_) => const {}),
        ],
        child: const MaterialApp(home: DriverMapTab()),
      ),
    );
    await tester.pumpAndSettle();

    final map = find.byType(DriverPlanMap);
    expect(tester.widget<DriverPlanMap>(map).selectedId, '2');
    await tester.drag(find.byType(PageView), const Offset(-650, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<DriverPlanMap>(map).selectedId, '3');

    await tester.tap(find.text('Đơn 3'));
    await tester.pumpAndSettle();
    expect(find.byType(DriverStopDetailSheet), findsOneWidget);
    expect(find.text('Điểm 3 · Chờ giao'), findsOneWidget);
  });
}

class _TestDriver extends DriverNotifier {
  @override
  Future<DriverModel?> build() async => _profile(10.03);

  @override
  Future<void> refreshProfile() async {
    state = AsyncData(_profile(10.04));
  }

  DriverModel _profile(double latitude) =>
      DriverModel.fromJson({'current_lat': latitude, 'current_lng': 105.78});
}

class _TestPlans extends DriverDispatchPlansNotifier {
  _TestPlans(this.plan);

  final DispatchPlanModel plan;

  @override
  Future<List<DispatchPlanModel>> build() async => [plan];
}

class _TestOrders extends DriverOrdersNotifier {
  _TestOrders(this.orders);

  final List<OrderModel> orders;

  @override
  Future<List<OrderModel>> build() async => orders;
}
