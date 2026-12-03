// features/driver/presentation/widgets/driver_notifications_sheet.dart

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_notification_model.dart';

class DriverNotificationsSheet extends ConsumerStatefulWidget {
  const DriverNotificationsSheet({
    super.key,
    required this.onNavigateToRoute,
    this.onNavigateToEarnings,
    this.onNavigateToProfile,
  });

  final VoidCallback onNavigateToRoute;
  final VoidCallback? onNavigateToEarnings;
  final VoidCallback? onNavigateToProfile;

  @override
  ConsumerState<DriverNotificationsSheet> createState() =>
      _DriverNotificationsSheetState();
}

class _DriverNotificationsSheetState
    extends ConsumerState<DriverNotificationsSheet> {
  String _filter = 'ALL';

  String _formatRelativeTime(DateTime time) {
    final diff = DateTime.now().difference(time);
    if (diff.inSeconds < 60) return 'Vừa xong';
    if (diff.inMinutes < 60) return '${diff.inMinutes} phút trước';
    if (diff.inHours < 24) return '${diff.inHours} giờ trước';
    final d = time.toLocal();
    final dd = d.day.toString().padLeft(2, '0');
    final mm = d.month.toString().padLeft(2, '0');
    final hh = d.hour.toString().padLeft(2, '0');
    final min = d.minute.toString().padLeft(2, '0');
    return '$hh:$min · $dd/$mm';
  }

  _NotificationPresentation _presentationFor(DriverNotificationModel item) {
    switch (item.category) {
      case 'DISPATCH':
        return _NotificationPresentation(
          label: item.templateCode == 'plan.cancelled'
              ? 'Huỷ lộ trình'
              : 'Lộ trình',
          icon: Icons.alt_route_rounded,
          color: item.templateCode == 'plan.cancelled'
              ? AppColors.warning
              : AppColors.primary,
          onTap: () {
            Navigator.of(context).pop();
            widget.onNavigateToRoute();
          },
        );
      case 'INCIDENT':
      case 'DELIVERY':
        return _NotificationPresentation(
          label: item.templateCode == 'return.approved'
              ? 'Hoàn hàng'
              : 'Xử lý sự cố',
          icon: item.templateCode == 'return.approved'
              ? Icons.assignment_return_rounded
              : Icons.verified_user_rounded,
          color: AppColors.accent,
          onTap: () {
            Navigator.of(context).pop();
            widget.onNavigateToRoute();
          },
        );
      case 'EARNINGS':
        return _NotificationPresentation(
          label: item.templateCode == 'settlement.paid'
              ? 'Đã thanh toán'
              : 'Thu nhập',
          icon: Icons.account_balance_wallet_rounded,
          color: AppColors.success,
          onTap: () {
            Navigator.of(context).pop();
            widget.onNavigateToEarnings?.call();
          },
        );
      default:
        return _NotificationPresentation(
          label: 'Hồ sơ tài xế',
          icon: Icons.badge_rounded,
          color: AppColors.primary,
          onTap: () {
            Navigator.of(context).pop();
            widget.onNavigateToProfile?.call();
          },
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final notificationsState = ref.watch(driverNotificationsProvider);

    return DraggableScrollableSheet(
      initialChildSize: 0.78,
      minChildSize: 0.5,
      maxChildSize: 0.94,
      expand: false,
      builder: (context, scrollController) {
        return Container(
          decoration: const BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.vertical(top: Radius.circular(10)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const SizedBox(height: 10),
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: AppColors.divider,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 14, 12, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Thông báo',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                    IconButton(
                      tooltip: 'Đóng',
                      onPressed: () => Navigator.of(context).pop(),
                      icon: const Icon(Icons.close_rounded, size: 22),
                    ),
                  ],
                ),
              ),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 6,
                ),
                child: Row(
                  children: [
                    _NotificationFilter(
                      label: 'Tất cả',
                      selected: _filter == 'ALL',
                      onTap: () => setState(() => _filter = 'ALL'),
                    ),
                    const SizedBox(width: 8),
                    _NotificationFilter(
                      label: 'Lộ trình & Sự cố',
                      selected: _filter == 'ROUTE',
                      onTap: () => setState(() => _filter = 'ROUTE'),
                    ),
                    const SizedBox(width: 8),
                    _NotificationFilter(
                      label: 'Thu nhập',
                      selected: _filter == 'FINANCE',
                      onTap: () => setState(() => _filter = 'FINANCE'),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1, color: AppColors.divider),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: ref
                      .read(driverNotificationsProvider.notifier)
                      .refresh,
                  child: notificationsState.when(
                    loading: () => const Center(
                      child: CircularProgressIndicator(
                        color: AppColors.primary,
                      ),
                    ),
                    error: (_, _) => ListView(
                      controller: scrollController,
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.all(24),
                      children: const [
                        Text(
                          'Không tải được thông báo. Kéo xuống để tải lại.',
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                    data: (items) {
                      final filtered = items.where((item) {
                        if (_filter == 'ROUTE') {
                          return item.category == 'DISPATCH' ||
                              item.category == 'INCIDENT' ||
                              item.category == 'DELIVERY';
                        }
                        if (_filter == 'FINANCE') {
                          return item.category == 'EARNINGS';
                        }
                        return true;
                      }).toList();

                      if (filtered.isEmpty) {
                        return ListView(
                          controller: scrollController,
                          physics: const AlwaysScrollableScrollPhysics(),
                          padding: const EdgeInsets.all(32),
                          children: const [
                            SizedBox(height: 36),
                            Icon(
                              Icons.notifications_none_rounded,
                              size: 48,
                              color: AppColors.textHint,
                            ),
                            SizedBox(height: 12),
                            Text(
                              'Chưa có thông báo mới',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 15,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                            SizedBox(height: 6),
                            Text(
                              'Khi có lộ trình mới, phản hồi xử lý sự cố từ điều phối viên hoặc thanh toán thu nhập, bạn sẽ nhận thông báo tại đây.',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 13,
                                height: 1.45,
                                color: AppColors.textSecondary,
                              ),
                            ),
                          ],
                        );
                      }

                      return ListView.separated(
                        controller: scrollController,
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
                        itemCount: filtered.length,
                        separatorBuilder: (_, _) => const Divider(height: 1),
                        itemBuilder: (context, index) {
                          final item = filtered[index];
                          final pres = _presentationFor(item);
                          return InkWell(
                            onTap: pres.onTap,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 4,
                                vertical: 13,
                              ),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Icon(pres.icon, size: 20, color: pres.color),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          '${pres.label} · ${_formatRelativeTime(item.createdAt)}',
                                          style: Theme.of(
                                            context,
                                          ).textTheme.bodySmall,
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          item.title,
                                          style: Theme.of(
                                            context,
                                          ).textTheme.titleSmall,
                                        ),
                                        if (item.body.isNotEmpty) ...[
                                          const SizedBox(height: 4),
                                          Text(
                                            item.body,
                                            style: Theme.of(
                                              context,
                                            ).textTheme.bodyMedium,
                                          ),
                                        ],
                                      ],
                                    ),
                                  ),
                                  const Icon(
                                    Icons.chevron_right_rounded,
                                    color: AppColors.textSecondary,
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      );
                    },
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _NotificationPresentation {
  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  const _NotificationPresentation({
    required this.label,
    required this.icon,
    required this.color,
    required this.onTap,
  });
}

class _NotificationFilter extends StatelessWidget {
  const _NotificationFilter({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      onPressed: onTap,
      style: TextButton.styleFrom(
        foregroundColor: selected ? Colors.white : AppColors.textSecondary,
        backgroundColor: selected ? AppColors.primary : Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      child: Text(label),
    );
  }
}
