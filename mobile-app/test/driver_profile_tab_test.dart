import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swiftroute_app/domain/entities/user.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_model.dart';
import 'package:swiftroute_app/features/driver/presentation/screens/driver_profile_tab.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_account_avatar.dart';
import 'package:swiftroute_app/presentation/providers/auth_provider.dart';

const _accountId = '328832da-6a20-4df2-98b6-cf9b151e9746';

void main() {
  testWidgets('hides synthetic email and UUID fallback on a narrow screen', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 780);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const internalLogin = 'driver+$_accountId@DRIVER.SWIFTROUTE.INTERNAL';

    await _showProfile(
      tester,
      driverName: _accountId,
      accountName: internalLogin,
      email: internalLogin,
    );

    expect(find.text('Hồ sơ tài xế'), findsOneWidget);
    expect(find.text('Tài xế'), findsOneWidget);
    expect(find.textContaining(_accountId), findsNothing);
    expect(find.text('Email'), findsNothing);
    expect(find.text('0901234567'), findsOneWidget);
    expect(find.text('65-B1 123.45'), findsOneWidget);
    expect(find.text('Đổi ảnh đại diện'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('keeps real contact email and the name from the driver profile', (
    tester,
  ) async {
    await _showProfile(
      tester,
      driverName: 'Nguyễn An',
      accountName: 'Tên đăng nhập',
      email: 'nguyen.an@example.test',
    );

    expect(find.text('Nguyễn An'), findsOneWidget);
    expect(find.text('nguyen.an@example.test'), findsOneWidget);
    expect(find.textContaining(_accountId), findsNothing);
  });
}

Future<void> _showProfile(
  WidgetTester tester, {
  required String driverName,
  required String accountName,
  required String email,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        currentUserProvider.overrideWithValue(
          User(id: _accountId, email: email, name: accountName, role: 'DRIVER'),
        ),
        driverProvider.overrideWith(() => _ProfileFixture(driverName)),
        driverAvatarProvider(_accountId).overrideWith((ref) => null),
      ],
      child: MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.25)),
          child: child!,
        ),
        home: const DriverProfileTab(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _ProfileFixture extends DriverNotifier {
  _ProfileFixture(this.name);

  final String name;

  @override
  Future<DriverModel> build() async => DriverModel(
    id: 'driver-fixture',
    fullName: name,
    phone: '0901234567',
    licensePlate: '65-B1 123.45',
    vehicleType: 'MOTORCYCLE',
    driverType: 'DEDICATED',
    isAvailable: true,
    status: 'ACTIVE',
  );
}
