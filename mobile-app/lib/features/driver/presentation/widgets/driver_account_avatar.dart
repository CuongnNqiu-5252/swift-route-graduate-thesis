import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:swiftroute_app/core/network/dio.dart';

const _avatarPath = '/auth/me/avatar';
const _uploadLimit = 8 * 1024 * 1024;

final driverAvatarProvider = FutureProvider.autoDispose
    .family<Uint8List?, String>((ref, accountId) async {
      final cancelToken = CancelToken();
      ref.onDispose(cancelToken.cancel);
      final response = await ref
          .watch(dioProvider)
          .get<Uint8List>(
            _avatarPath,
            options: Options(responseType: ResponseType.bytes),
            cancelToken: cancelToken,
          );
      return response.statusCode == 200 ? response.data : null;
    });

class DriverAccountAvatar extends ConsumerStatefulWidget {
  const DriverAccountAvatar({
    super.key,
    required this.accountId,
    required this.name,
  });

  final String? accountId;
  final String name;

  @override
  ConsumerState<DriverAccountAvatar> createState() =>
      _DriverAccountAvatarState();
}

class _DriverAccountAvatarState extends ConsumerState<DriverAccountAvatar> {
  bool _busy = false;

  Future<void> _replace() async {
    final accountId = widget.accountId;
    if (accountId == null || _busy) return;
    setState(() => _busy = true);
    try {
      final photo = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 85,
      );
      if (photo == null || !mounted) return;
      final length = await photo.length();
      if (!mounted) return;
      if (length == 0 || length > _uploadLimit) {
        _showMessage('Chọn một ảnh JPG hoặc PNG tối đa 8 MB.');
        return;
      }
      final bytes = await photo.readAsBytes();
      if (!mounted) return;
      await ref
          .read(dioProvider)
          .put<Uint8List>(
            _avatarPath,
            data: bytes,
            options: Options(
              contentType: 'application/octet-stream',
              responseType: ResponseType.bytes,
            ),
          );
      if (!mounted) return;
      ref.invalidate(driverAvatarProvider(accountId));
      _showMessage('Đã cập nhật ảnh đại diện.');
    } catch (_) {
      if (mounted) {
        _showMessage(
          'Không thể cập nhật ảnh đại diện. Hãy kiểm tra ảnh và thử lại.',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _showMessage(String message) {
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final accountId = widget.accountId;
    final avatar = accountId == null
        ? null
        : ref.watch(driverAvatarProvider(accountId)).valueOrNull;
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Row(
      children: [
        CircleAvatar(
          radius: 34,
          backgroundColor: colors.primaryContainer,
          foregroundImage: avatar == null || avatar.isEmpty
              ? null
              : MemoryImage(avatar),
          child: Icon(
            Icons.person_outline_rounded,
            size: 32,
            color: colors.onPrimaryContainer,
          ),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(widget.name, style: theme.textTheme.titleLarge),
              if (accountId != null)
                TextButton(
                  onPressed: _busy ? null : _replace,
                  style: TextButton.styleFrom(
                    minimumSize: const Size(48, 48),
                    padding: EdgeInsets.zero,
                  ),
                  child: Wrap(
                    spacing: 7,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (_busy)
                        const SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      else
                        const Icon(Icons.photo_camera_outlined, size: 18),
                      const Text('Đổi ảnh đại diện'),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}
