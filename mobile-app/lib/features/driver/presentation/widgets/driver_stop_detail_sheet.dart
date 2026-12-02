import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/core/utils/formatters.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_delivery_pod_sheet.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_incident_sheet.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_plan_map.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';
import 'package:url_launcher/url_launcher.dart';

class DriverStopDetailSheet extends ConsumerWidget {
  const DriverStopDetailSheet({
    super.key,
    required this.order,
    required this.sequenceNumber,
  });

  final OrderModel order;
  final int? sequenceNumber;

  static Future<void> show(
    BuildContext context, {
    required OrderModel order,
    required int? sequenceNumber,
  }) => showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (_) =>
        DriverStopDetailSheet(order: order, sequenceNumber: sequenceNumber),
  );

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final current =
        ref.watch(driverRouteWorkProvider).latestFor(order) ?? order;
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.82,
      ),
      child: SafeArea(
        top: false,
        child: _TabbedStopDetails(
          order: current,
          summary: SingleChildScrollView(
            key: const PageStorageKey('stop-summary'),
            child: _StopDetails(order: current, sequenceNumber: sequenceNumber),
          ),
        ),
      ),
    );
  }
}

class DriverStopDetailsScreen extends ConsumerWidget {
  const DriverStopDetailsScreen({
    super.key,
    required this.order,
    this.sequenceNumber,
  });

  final OrderModel order;
  final int? sequenceNumber;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final current =
        ref.watch(driverRouteWorkProvider).latestFor(order) ?? order;
    final position = ref.watch(driverMapPositionProvider);
    return Scaffold(
      appBar: AppBar(title: Text(current.displayCode)),
      body: SafeArea(
        top: false,
        child: _TabbedStopDetails(
          order: current,
          summary: ListView(
            key: const PageStorageKey('stop-summary'),
            children: [
              SizedBox(
                height: (MediaQuery.sizeOf(context).height * 0.34).clamp(
                  184.0,
                  340.0,
                ),
                child: DriverPlanMap(
                  stops: [current],
                  selectedId: current.id,
                  driverPosition: position,
                ),
              ),
              _StopDetails(order: current, sequenceNumber: sequenceNumber),
            ],
          ),
        ),
      ),
    );
  }
}

class _TabbedStopDetails extends StatelessWidget {
  const _TabbedStopDetails({required this.order, required this.summary});

  final OrderModel order;
  final Widget summary;

  @override
  Widget build(BuildContext context) {
    if (order.customFields.isEmpty && order.customFieldDefinitions.isEmpty) {
      return summary;
    }
    final definitions = {
      for (final item in order.customFieldDefinitions) item.id: item,
    };
    final fields = {
      ...definitions.keys,
      ...order.customFields.keys,
    }.toList(growable: false);

    return DefaultTabController(
      length: 2,
      child: Column(
        children: [
          const Material(
            color: AppColors.card,
            child: TabBar(
              tabs: [
                Tab(child: Text('Thông tin đơn', textAlign: TextAlign.center)),
                Tab(
                  child: Text('Trường tùy chỉnh', textAlign: TextAlign.center),
                ),
              ],
            ),
          ),
          Expanded(
            child: TabBarView(
              children: [
                summary,
                ListView.builder(
                  key: const PageStorageKey('stop-custom-fields'),
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                  itemCount: fields.length,
                  itemBuilder: (context, index) {
                    final key = fields[index];
                    final field = definitions[key];
                    final value = order.customFields[key];
                    final label = field?.label ?? key.replaceAll('_', ' ');
                    if (field?.type == 'IMAGE' &&
                        value is List &&
                        value.isNotEmpty) {
                      return _FieldImages(
                        label: label,
                        urls: value.whereType<String>().toList(),
                      );
                    }
                    return _InfoRow(
                      label: label,
                      value: field?.displayValue(value) ?? _displayValue(value),
                    );
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static String _displayValue(Object? value) => switch (value) {
    null => '—',
    true => 'Có',
    false => 'Không',
    String text => text.trim().isEmpty ? '—' : text,
    List<Object?> items =>
      items.isEmpty ? '—' : items.map(_displayValue).join(', '),
    _ => value.toString(),
  };
}

class _FieldImages extends StatelessWidget {
  const _FieldImages({required this.label, required this.urls});

  final String label;
  final List<String> urls;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (index, url) in urls.indexed)
              InkWell(
                onTap: () => showDialog<void>(
                  context: context,
                  builder: (_) => Dialog.fullscreen(
                    child: Scaffold(
                      appBar: AppBar(title: Text(label)),
                      body: Center(
                        child: InteractiveViewer(
                          child: Image.network(
                            url,
                            fit: BoxFit.contain,
                            errorBuilder: (_, _, _) =>
                                const Text('Không tải được ảnh'),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                child: Image.network(
                  url,
                  width: 76,
                  height: 76,
                  fit: BoxFit.cover,
                  semanticLabel: '$label ${index + 1}',
                  errorBuilder: (_, _, _) => const SizedBox.square(
                    dimension: 76,
                    child: Icon(Icons.broken_image_outlined),
                  ),
                ),
              ),
          ],
        ),
      ],
    ),
  );
}

class _StopDetails extends ConsumerWidget {
  const _StopDetails({required this.order, required this.sequenceNumber});

  final OrderModel order;
  final int? sequenceNumber;

  Future<void> _openDirections(BuildContext context, OrderModel stop) async {
    final point = DriverRouteWork.stopPosition(stop);
    final address = point == null
        ? (stop.isReturnTask ? stop.pickupAddress : stop.deliveryAddress).trim()
        : '${point.latitude},${point.longitude}';
    if (address.isEmpty) return;
    final encodedAddress = Uri.encodeComponent(address);
    final appUri = kIsWeb
        ? null
        : switch (defaultTargetPlatform) {
            TargetPlatform.android => Uri.parse(
              'google.navigation:q=$encodedAddress',
            ),
            TargetPlatform.iOS => Uri.parse(
              'comgooglemaps://?daddr=$encodedAddress&directionsmode=driving',
            ),
            _ => null,
          };
    final uri = Uri.https('www.google.com', '/maps/dir/', {
      'api': '1',
      'destination': address,
      'dir_action': 'navigate',
    });
    for (final target in [?appUri, uri]) {
      try {
        if (await launchUrl(target, mode: LaunchMode.externalApplication)) {
          return;
        }
      } catch (_) {}
    }
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Không mở được Google Maps.')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final work = ref.watch(driverRouteWorkProvider);
    final liveStop = work.latestFor(order);
    final stop = liveStop ?? order;
    final plan = stop.isReturnTask ? null : work.planFor(stop.id);
    final active =
        liveStop != null &&
        DriverRouteWork.canDeliver(stop) &&
        work.activeStop?.id == stop.id;
    final canOverride =
        liveStop != null &&
        !active &&
        plan != null &&
        DriverRouteWork.canDeliver(stop);
    final returning =
        stop.isReturnTask &&
        liveStop?.deliveryTaskStatus == DeliveryTaskStatus.outForDelivery;
    final delivered = stop.deliveryTaskStatus == DeliveryTaskStatus.completed;
    final arrival = plan?.arrivalFor(stop.id);
    final name = stop.recipientName?.trim();
    final theme = Theme.of(context);
    final address = stop.isReturnTask
        ? stop.pickupAddress
        : stop.deliveryAddress;
    final hasDirections =
        address.trim().isNotEmpty || DriverRouteWork.stopPosition(stop) != null;
    final rank = plan?.orderedStopIds.indexOf(stop.id);
    final sequence = rank != null && rank >= 0 ? rank + 1 : sequenceNumber;

    return ColoredBox(
      color: AppColors.card,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              [
                if (sequence != null) 'Điểm $sequence',
                if (active)
                  'Đang giao'
                else if (returning)
                  'Đang hoàn hàng'
                else if (delivered)
                  stop.isReturnTask ? 'Đã hoàn hàng' : 'Đã giao'
                else if (DriverRouteWork.canDeliver(stop))
                  'Chờ giao'
                else if (stop.deliveryTaskStatus case final status?)
                  status.displayName,
              ].join(' · '),
              style: theme.textTheme.bodySmall?.copyWith(
                color: delivered ? AppColors.success : AppColors.textSecondary,
              ),
            ),
            const SizedBox(height: 5),
            Text(
              name?.isNotEmpty == true ? name! : stop.displayCode,
              style: theme.textTheme.titleLarge,
            ),
            if (arrival != null && !delivered) ...[
              const SizedBox(height: 4),
              Text(
                'Dự kiến đến ${AppFormatters.time(arrival)}',
                style: theme.textTheme.bodyMedium,
              ),
            ],
            if (active || canOverride || returning) const SizedBox(height: 16),
            if (active || returning)
              OverflowBar(
                alignment: MainAxisAlignment.start,
                overflowAlignment: OverflowBarAlignment.start,
                spacing: 8,
                overflowSpacing: 8,
                children: [
                  FilledButton.icon(
                    onPressed: hasDirections
                        ? () => _openDirections(context, stop)
                        : null,
                    icon: const Icon(Icons.navigation_outlined),
                    label: const Text('Chỉ đường'),
                  ),
                  FilledButton.icon(
                    onPressed: () async {
                      if (await DriverDeliveryPodSheet.show(context, stop) &&
                          context.mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text(
                              returning
                                  ? 'Đã ghi nhận hoàn hàng ${stop.displayCode}.'
                                  : 'Đã ghi nhận giao xong ${stop.displayCode}.',
                            ),
                          ),
                        );
                      }
                    },
                    icon: const Icon(Icons.check_rounded),
                    label: Text(returning ? 'hoàn hàng' : 'Hoàn thành'),
                  ),
                ],
              )
            else if (canOverride)
              FilledButton.icon(
                onPressed: () {
                  final selection = ref.read(
                    driverStopOverridesProvider.notifier,
                  );
                  selection.state = {plan.planId: stop.id};
                },
                icon: const Icon(Icons.swap_vert_rounded),
                label: const Text('Ghi đè'),
              ),
            const SizedBox(height: 16),
            _InfoRow(
              label: stop.isReturnTask ? 'Địa chỉ trả hàng' : 'Địa chỉ giao',
              value: address,
            ),
            if (!stop.isReturnTask &&
                stop.recipientPhone?.trim().isNotEmpty == true)
              _InfoRow(
                label: 'Điện thoại',
                value: stop.recipientPhone!.trim(),
                onTap: () =>
                    AppFormatters.callPhone(context, stop.recipientPhone),
              ),
            if (stop.timeWindowStart != null && stop.timeWindowEnd != null)
              _InfoRow(
                label: 'Khung giờ giao',
                value: AppFormatters.timeWindow(
                  stop.timeWindowStart,
                  stop.timeWindowEnd,
                ),
              ),
            if (stop.weightKg > 0)
              _InfoRow(label: 'Khối lượng', value: '${stop.weightKg} kg'),
            if (stop.packageDescription?.trim().isNotEmpty == true)
              _InfoRow(label: 'Mô tả', value: stop.packageDescription!.trim()),
            if (stop.notes?.trim().isNotEmpty == true)
              _InfoRow(label: 'Ghi chú', value: stop.notes!.trim()),
            if (active || returning)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => DriverIncidentSheet.show(context, stop),
                  icon: const Icon(Icons.report_problem_outlined),
                  label: const Text('Báo sự cố'),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value, this.onTap});

  final String label;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: 1),
        InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 11),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: theme.textTheme.bodySmall),
                const SizedBox(height: 3),
                Text(
                  value,
                  style: theme.textTheme.bodyLarge?.copyWith(
                    color: onTap == null
                        ? AppColors.textPrimary
                        : AppColors.primary,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
