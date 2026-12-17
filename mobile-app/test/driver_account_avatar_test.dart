import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
// ignore: depend_on_referenced_packages
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:swiftroute_app/core/network/dio.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_account_avatar.dart';

void main() {
  testWidgets('uploads the chosen photo and redraws the driver avatar', (
    tester,
  ) async {
    final image = base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEElEQVQImWNwa9oCRwzEcQBi8hfBJMdDPwAAAABJRU5ErkJggg==',
    );
    final previousPicker = ImagePickerPlatform.instance;
    ImagePickerPlatform.instance = _FixturePicker(image);
    addTearDown(() => ImagePickerPlatform.instance = previousPicker);

    final dio = Dio();
    var saved = false;
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          expect(request.path, '/auth/me/avatar');
          if (request.method == 'PUT') {
            expect(request.contentType, 'application/octet-stream');
            expect(request.data, image);
            saved = true;
          }
          handler.resolve(
            Response<Uint8List>(
              requestOptions: request,
              statusCode: saved ? 200 : 204,
              data: saved ? image : null,
            ),
          );
        },
      ),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [dioProvider.overrideWithValue(dio)],
        child: const MaterialApp(
          home: Scaffold(
            body: DriverAccountAvatar(
              accountId: 'driver-test',
              name: 'Nguyễn Minh Anh',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.widget<CircleAvatar>(find.byType(CircleAvatar)).foregroundImage,
      isNull,
    );

    await tester.tap(find.text('Đổi ảnh đại diện'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    expect(saved, isTrue);
    expect(find.text('Đã cập nhật ảnh đại diện.'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(
      tester.widget<CircleAvatar>(find.byType(CircleAvatar)).foregroundImage,
      isA<MemoryImage>(),
    );
  });
}

class _FixturePicker extends ImagePickerPlatform {
  _FixturePicker(this.image);

  final Uint8List image;

  @override
  Future<XFile?> getImageFromSource({
    required ImageSource source,
    ImagePickerOptions options = const ImagePickerOptions(),
  }) async {
    expect(source, ImageSource.gallery);
    return XFile.fromData(image, mimeType: 'image/png', name: 'avatar.png');
  }
}
