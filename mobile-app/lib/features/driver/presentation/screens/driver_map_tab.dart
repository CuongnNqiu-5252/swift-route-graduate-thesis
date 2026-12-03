import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/data/models/dispatch_plan_model.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_plan_map.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_stop_detail_sheet.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';

class DriverMapTab extends ConsumerWidget {
  const DriverMapTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final work = ref.watch(driverRouteWorkProvider);
    final plan = work.currentPlan;
    final loading =
        ref.watch(driverDispatchPlansProvider).isLoading ||
        ref.watch(driverOrdersProvider).isLoading;
    final stops = plan == null ? const <OrderModel>[] : work.stopsFor(plan);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Bản đồ'),
        actions: [
          IconButton(
            tooltip: 'Tải lại tuyến',
            onPressed: loading
                ? null
                : () {
                    unawaited(
                      ref.read(driverDispatchPlansProvider.notifier).refresh(),
                    );
                    unawaited(
                      ref.read(driverOrdersProvider.notifier).refreshOrders(),
                    );
                  },
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: stops.isEmpty
          ? Center(
              child: loading
                  ? const CircularProgressIndicator()
                  : Text(
                      plan == null
                          ? 'Chưa có tuyến đang giao'
                          : 'Chưa có dữ liệu điểm giao',
                    ),
            )
          : _MapRoute(
              key: ValueKey(plan!.planId),
              plan: plan,
              stops: stops,
              activeId: work.activeFor(plan)?.id,
            ),
    );
  }
}

class _MapRoute extends ConsumerStatefulWidget {
  const _MapRoute({
    super.key,
    required this.plan,
    required this.stops,
    this.activeId,
  });

  final DispatchPlanModel plan;
  final List<OrderModel> stops;
  final String? activeId;

  @override
  ConsumerState<_MapRoute> createState() => _MapRouteState();
}

class _MapRouteState extends ConsumerState<_MapRoute> {
  late final PageController _pages;
  String? _selectedId;
  bool _browsing = false;

  @override
  void initState() {
    super.initState();
    final activeIndex = widget.stops.indexWhere(
      (order) => order.id == widget.activeId,
    );
    final index = activeIndex < 0 ? 0 : activeIndex;
    _selectedId = widget.stops[index].id;
    _pages = PageController(initialPage: index, viewportFraction: 0.87);
  }

  @override
  void didUpdateWidget(covariant _MapRoute oldWidget) {
    super.didUpdateWidget(oldWidget);
    final nextId =
        !_browsing || !widget.stops.any((stop) => stop.id == _selectedId)
        ? widget.activeId ?? widget.stops.first.id
        : _selectedId;
    final previousIndex = oldWidget.stops.indexWhere(
      (stop) => stop.id == _selectedId,
    );
    final index = widget.stops.indexWhere((stop) => stop.id == nextId);
    _selectedId = nextId;
    if (index >= 0 && index != previousIndex) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _pages.hasClients && _selectedId == nextId) {
          _pages.jumpToPage(index);
        }
      });
    }
  }

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final driver = ref.watch(driverMapPositionProvider);
    final fontScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final cardHeight = (112 * fontScale + 16).clamp(120.0, 206.0);
    return Stack(
      fit: StackFit.expand,
      children: [
        DriverPlanMap(
          plan: widget.plan,
          stops: widget.stops,
          selectedId: _selectedId,
          driverPosition: driver,
          bottomInset: cardHeight + 10,
          onStopSelected: (orderId) {
            final index = widget.stops.indexWhere(
              (order) => order.id == orderId,
            );
            if (index < 0 || !_pages.hasClients) return;
            setState(() => _browsing = true);
            _pages.animateToPage(
              index,
              duration: const Duration(milliseconds: 280),
              curve: Curves.easeOut,
            );
          },
        ),
        Positioned(
          left: 0,
          right: 0,
          bottom: 10,
          height: cardHeight,
          child: NotificationListener<ScrollStartNotification>(
            onNotification: (event) {
              if (event.dragDetails != null) _browsing = true;
              return false;
            },
            child: PageView.builder(
              controller: _pages,
              itemCount: widget.stops.length,
              onPageChanged: (index) {
                if (index < widget.stops.length) {
                  setState(() => _selectedId = widget.stops[index].id);
                }
              },
              itemBuilder: (context, index) {
                final order = widget.stops[index];
                final done =
                    order.deliveryTaskStatus == DeliveryTaskStatus.completed;
                final active = order.id == widget.activeId;
                final sequence =
                    widget.plan.orderedStopIds.indexOf(order.id) + 1;
                return Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 5,
                    vertical: 4,
                  ),
                  child: Material(
                    color: AppColors.card,
                    elevation: 2,
                    borderRadius: BorderRadius.circular(8),
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: () => DriverStopDetailSheet.show(
                        context,
                        order: order,
                        sequenceNumber: sequence,
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          children: [
                            Icon(
                              done
                                  ? Icons.check_circle_outline
                                  : Icons.place_outlined,
                              color: done
                                  ? AppColors.success
                                  : AppColors.primary,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Text(
                                    'Điểm $sequence · ${widget.plan.orderedStopIds.length}${active
                                        ? ' · Đang giao'
                                        : done
                                        ? ' · Đã giao'
                                        : ''}',
                                    style: Theme.of(
                                      context,
                                    ).textTheme.bodySmall,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  Text(
                                    order.recipientName?.trim().isNotEmpty ==
                                            true
                                        ? order.recipientName!.trim()
                                        : order.displayCode,
                                    style: Theme.of(
                                      context,
                                    ).textTheme.titleMedium,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  Text(
                                    order.deliveryAddress,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ],
                              ),
                            ),
                            const Icon(
                              Icons.chevron_right,
                              color: AppColors.textSecondary,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ),
      ],
    );
  }
}
