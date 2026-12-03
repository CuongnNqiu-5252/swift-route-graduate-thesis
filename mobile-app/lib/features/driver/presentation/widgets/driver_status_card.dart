// features/driver/presentation/widgets/driver_status_card.dart

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/core/utils/formatters.dart';
import 'package:swiftroute_app/core/utils/location_helper.dart';
import 'package:swiftroute_app/core/utils/polyline_decoder.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_model.dart';

class DriverStatusCard extends ConsumerStatefulWidget {
  const DriverStatusCard({super.key, required this.driver});

  final DriverModel? driver;

  @override
  ConsumerState<DriverStatusCard> createState() => _DriverStatusCardState();
}

class _DriverStatusCardState extends ConsumerState<DriverStatusCard> {
  bool _isSyncingLocation = false;
  DateTime? _lastSyncTime;

  Future<void> _handleGpsSync() async {
    setState(() => _isSyncingLocation = true);
    try {
      final position = await LocationHelper.getCurrentPosition();
      if (position == null) throw StateError('Không lấy được vị trí GPS');
      if (!mounted) return;
      ref.read(driverPositionProvider.notifier).state = LatLng(
        position.latitude,
        position.longitude,
      );
      final ok = await ref
          .read(driverProvider.notifier)
          .reportLocation(
            lat: position.latitude,
            lng: position.longitude,
            accuracyM: position.accuracy < 0 ? 0 : position.accuracy,
            speedMps: position.speed < 0 ? 0 : position.speed,
            bearing: position.heading < 0 ? 0 : position.heading,
            recordedAt: position.timestamp,
            sequence: DateTime.now().millisecondsSinceEpoch,
          );
      if (mounted) {
        if (ok) setState(() => _lastSyncTime = DateTime.now());
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              ok
                  ? 'Đã đồng bộ vị trí GPS lúc ${AppFormatters.time(DateTime.now())}'
                  : 'Không đồng bộ được GPS. Kiểm tra mạng và thử lại.',
            ),
          ),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            backgroundColor: AppColors.error,
            content: Text('Chưa cấp quyền vị trí GPS cho ứng dụng.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isSyncingLocation = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final driver = widget.driver;
    final isAvailable = driver?.isAvailable ?? false;
    final isApproved = driver?.status == 'ACTIVE';

    final title = isAvailable
        ? 'Trong ca'
        : switch (driver?.status) {
            'ACTIVE' => 'Ngoài ca',
            'PENDING_APPROVAL' => 'Chờ duyệt hồ sơ',
            'SUSPENDED' => 'Tài khoản tạm ngưng',
            null => 'Chưa tải được trạng thái ca',
            _ => 'Chưa hoàn tất hồ sơ',
          };
    final theme = Theme.of(context);

    return DecoratedBox(
      decoration: BoxDecoration(
        color: isAvailable ? AppColors.primarySoft : AppColors.surface,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 4, 8, 4),
        child: Row(
          children: [
            Icon(
              isAvailable
                  ? Icons.sensors_rounded
                  : Icons.pause_circle_outline_rounded,
              color: isAvailable ? AppColors.primary : AppColors.textSecondary,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: theme.textTheme.titleSmall),
                  if (isAvailable)
                    if (_lastSyncTime case final lastSync?)
                      Text(
                        'GPS · ${AppFormatters.time(lastSync)}',
                        style: theme.textTheme.bodySmall,
                      ),
                ],
              ),
            ),
            if (isAvailable)
              IconButton(
                tooltip: 'Cập nhật GPS',
                onPressed: _isSyncingLocation ? null : _handleGpsSync,
                icon: _isSyncingLocation
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(
                        Icons.my_location_rounded,
                        size: 20,
                        color: AppColors.primary,
                      ),
              ),
            Tooltip(
              message: isAvailable ? 'Kết thúc ca' : 'Bắt đầu ca',
              child: Switch(
                value: isAvailable,
                activeThumbColor: Colors.white,
                activeTrackColor: AppColors.primary,
                onChanged: isApproved
                    ? (_) =>
                          ref.read(driverProvider.notifier).toggleAvailability()
                    : null,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
