import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:signature/signature.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/delivery_proof_config_model.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_delivery_pod_sheet.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_signature_field.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';

void main() {
  testWidgets('The signing pad exports PNG and supports preview and clearing', (
    tester,
  ) async {
    Uint8List? png;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => DriverSignatureField(
              policy: ProofPolicy.optional,
              png: png,
              enabled: true,
              onChanged: (value) => setState(() => png = value),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Mở khung ký'));
    await tester.pumpAndSettle();
    final saveButton = find.widgetWithText(FilledButton, 'Xác nhận');
    expect(tester.widget<FilledButton>(saveButton).onPressed, isNull);

    final pad = tester.getCenter(find.byType(Signature));
    await tester.dragFrom(pad - const Offset(60, 30), const Offset(100, 60));
    await tester.pump();
    expect(tester.widget<FilledButton>(saveButton).onPressed, isNotNull);

    await tester.runAsync(() async {
      await tester.tap(saveButton);
      for (var frame = 0; frame < 50 && png == null; frame++) {
        await tester.pump(const Duration(milliseconds: 16));
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
    });
    await tester.pumpAndSettle();
    expect(png, isNotNull);
    expect(png!.take(8), orderedEquals([137, 80, 78, 71, 13, 10, 26, 10]));

    final preview = find.byType(Image);
    expect(
      tester.getSize(preview).width,
      greaterThan(tester.getSize(find.byType(OutlinedButton)).width * 0.8),
    );
    await tester.tap(find.text('Xem trước chữ ký'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    await tester.tap(find.text('Đóng'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Xóa chữ ký'));
    await tester.pumpAndSettle();
    expect(png, isNull);
    expect(find.text('Mở khung ký'), findsOneWidget);
  });

  testWidgets('A required signature blocks delivery before the API call', (
    tester,
  ) async {
    final order = OrderModel.fromJson({
      'id': 'order-1',
      'tenant_id': 'tenant-1',
      'delivery_task_id': 'task-1',
      'delivery_address': 'Cần Thơ',
    });
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          deliveryProofConfigProvider(order.tenantId).overrideWith(
            (_) => const DeliveryProofConfigModel(
              successNotePolicy: ProofPolicy.disabled,
              successPhotoPolicy: ProofPolicy.disabled,
              successSignaturePolicy: ProofPolicy.required,
            ),
          ),
        ],
        child: MaterialApp(
          home: Scaffold(body: DriverDeliveryPodSheet(order: order)),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Nguyễn Minh');
    final confirm = find.text('Xác nhận Giao thành công');
    await tester.ensureVisible(confirm);
    await tester.tap(confirm);
    await tester.pumpAndSettle();
    expect(find.text('Vui lòng thu thập chữ ký người nhận.'), findsOneWidget);
    expect(find.byType(DriverSignatureField), findsOneWidget);
  });
}
