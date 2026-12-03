import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_stop_detail_sheet.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';

void main() {
  final order = OrderModel.fromJson({
    'order_id': 'order-1',
    'delivery_address': 'Địa chỉ kiểm thử',
    'custom_fields': {
      'has_elevator': false,
      'floor_number': 0,
      'instructions': ['Lắp đặt', 'Kiểm tra'],
      for (var i = 1; i <= 40; i++) 'field_$i': 'Giá trị $i',
    },
  });

  test('Order custom fields survive cache serialization and copying', () {
    final restored = OrderModel.fromJson(order.copyWith().toJson());
    expect(restored.customFields, order.customFields);
    expect(restored.customFields['has_elevator'], isFalse);
    expect(restored.customFields['floor_number'], 0);
    expect(OrderModel.fromJson({}).customFields, isEmpty);
  });

  for (final asSheet in [false, true]) {
    testWidgets('Long custom fields scroll separately (sheet: $asSheet)', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            driverMapPositionProvider.overrideWithValue(null),
            driverRouteWorkProvider.overrideWithValue(
              DriverRouteWork(plans: [], orders: [order], overrides: const {}),
            ),
          ],
          child: MaterialApp(
            home: asSheet
                ? Scaffold(
                    body: Builder(
                      builder: (context) => TextButton(
                        onPressed: () => DriverStopDetailSheet.show(
                          context,
                          order: order,
                          sequenceNumber: null,
                        ),
                        child: const Text('Mở đơn'),
                      ),
                    ),
                  )
                : DriverStopDetailsScreen(order: order),
          ),
        ),
      );
      if (asSheet) await tester.tap(find.text('Mở đơn'));
      await tester.pumpAndSettle();

      expect(find.text('Địa chỉ kiểm thử'), findsOneWidget);
      expect(find.text('has elevator'), findsNothing);
      await tester.tap(find.text('Trường tùy chỉnh'));
      await tester.pumpAndSettle();
      expect(find.text('Địa chỉ kiểm thử'), findsNothing);
      expect(find.text('Không'), findsOneWidget);
      expect(find.text('0'), findsOneWidget);
      expect(find.text('Lắp đặt, Kiểm tra'), findsOneWidget);

      final fields = find.byKey(const PageStorageKey('stop-custom-fields'));
      final scrollable = find.descendant(
        of: fields,
        matching: find.byType(Scrollable),
      );
      await tester.scrollUntilVisible(
        find.text('Giá trị 40'),
        250,
        scrollable: scrollable,
      );
      await tester.pumpAndSettle();
      final position = tester.state<ScrollableState>(scrollable).position;
      position.jumpTo(position.maxScrollExtent);
      await tester.pumpAndSettle();
      expect(find.text('Giá trị 40').hitTestable(), findsOneWidget);
      expect(tester.takeException(), isNull);

      await tester.tap(find.text('Thông tin đơn'));
      await tester.pumpAndSettle();
      expect(find.text('Địa chỉ kiểm thử'), findsOneWidget);
    });
  }
}
