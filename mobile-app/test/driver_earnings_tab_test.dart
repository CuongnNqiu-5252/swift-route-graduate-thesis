import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_earning_model.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_earnings_tab.dart';

void main() {
  final summary = DriverEarningSummary(
    periodStart: DateTime.utc(2026, 10, 31, 17),
    periodEnd: DateTime.utc(2026, 11, 3, 10),
    pendingAmount: 12000,
    approvedAmount: 8000,
    paidAmount: 15000,
    totalAmount: 35000,
    deliveryCount: 3,
    currency: 'VND',
  );

  testWidgets('Plots daily and cumulative earnings on a narrow screen', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      _earningsScreen(
        DriverEarningsBundle(
          summary: summary,
          earnings: [
            _earning('paid', 'PAID', 15000, DateTime.utc(2026, 11, 2, 17)),
            _earning('approved', 'APPROVED', 8000, DateTime.utc(2026, 11, 1)),
            _earning(
              'cancelled',
              'CANCELLED',
              90000,
              DateTime.utc(2026, 11, 2),
            ),
            _earning(
              'pending',
              'PENDING',
              12000,
              DateTime.utc(2026, 10, 31, 18),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    final chart = find.byType(LineChart);
    Iterable<double> amounts() => tester
        .widget<LineChart>(chart)
        .data
        .lineBarsData
        .single
        .spots
        .map((spot) => spot.y);

    expect(find.text('Tổng thu nhập tháng 11'), findsOneWidget);
    expect(amounts(), [20000, 0, 15000]);
    await tester.tap(find.text('Lũy kế'));
    await tester.pumpAndSettle();
    expect(amounts(), [20000, 20000, 35000]);

    final details = find.text('Chi tiết nhiệm vụ');
    await tester.dragFrom(const Offset(309, 570), const Offset(0, -210));
    await tester.pumpAndSettle();
    await tester.ensureVisible(details);
    await tester.tap(details);
    await tester.pumpAndSettle();
    await tester.dragFrom(const Offset(309, 570), const Offset(0, -260));
    await tester.pumpAndSettle();
    expect(find.text('Đã hủy'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Shows the empty state when there are no recorded earnings', (
    tester,
  ) async {
    await tester.pumpWidget(
      _earningsScreen(DriverEarningsBundle(summary: summary, earnings: [])),
    );
    await tester.pumpAndSettle();

    expect(find.byType(LineChart), findsNothing);
    expect(find.text('Chưa có thu nhập được ghi nhận'), findsOneWidget);
  });

  testWidgets('Stacks payment amounts on a narrow screen with larger text', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      _earningsScreen(
        DriverEarningsBundle(summary: summary, earnings: []),
        textScale: 1.5,
      ),
    );
    await tester.pumpAndSettle();

    final pending = tester.getTopLeft(find.text('Chờ duyệt'));
    final approved = tester.getTopLeft(find.text('Đã duyệt'));
    final paid = tester.getTopLeft(find.text('Đã trả'));
    expect([pending.dx, approved.dx, paid.dx], everyElement(pending.dx));
    expect(pending.dy, lessThan(approved.dy));
    expect(approved.dy, lessThan(paid.dy));
    expect(tester.takeException(), isNull);
  });
}

Widget _earningsScreen(DriverEarningsBundle bundle, {double textScale = 1}) =>
    ProviderScope(
      overrides: [
        driverEarningsProvider.overrideWith(() => _TestEarnings(bundle)),
      ],
      child: MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: const DriverEarningsTab(),
      ),
    );

class _TestEarnings extends DriverEarningsNotifier {
  _TestEarnings(this.bundle);

  final DriverEarningsBundle bundle;

  @override
  Future<DriverEarningsBundle> build() async => bundle;
}

DriverEarningModel _earning(
  String id,
  String status,
  double netAmount,
  DateTime completedAt,
) => DriverEarningModel(
  id: id,
  orderId: id,
  distanceKm: 2,
  baseAmount: netAmount,
  distanceAmount: 0,
  bonusAmount: 0,
  adjustmentAmount: 0,
  netAmount: netAmount,
  status: status,
  completedAt: completedAt,
);
