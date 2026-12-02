import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/core/theme/app_theme.dart';
import 'package:swiftroute_app/core/utils/formatters.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_earning_model.dart';

class DriverEarningsTab extends ConsumerWidget {
  const DriverEarningsTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(driverEarningsProvider);
    return Scaffold(
      backgroundColor: Theme.of(context).colorScheme.surface,
      appBar: AppBar(
        title: const Text('Thu nhập'),
        backgroundColor: AppColors.primaryDark,
        foregroundColor: Colors.white,
        scrolledUnderElevation: 0,
        shape: const Border(),
        titleTextStyle: Theme.of(
          context,
        ).appBarTheme.titleTextStyle?.copyWith(color: Colors.white),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.read(driverEarningsProvider.notifier).refresh(),
        child: state.when(
          loading: () => const _EarningsSkeleton(),
          error: (_, _) => const _EarningsError(),
          data: (bundle) => _EarningsContent(bundle: bundle),
        ),
      ),
    );
  }
}

class _EarningsContent extends StatelessWidget {
  const _EarningsContent({required this.bundle});
  final DriverEarningsBundle bundle;

  @override
  Widget build(BuildContext context) {
    final summary = bundle.summary;
    final surface = Theme.of(context).colorScheme.surface;
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      children: [
        DecoratedBox(
          decoration: const BoxDecoration(color: AppColors.primaryDark),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 560),
                  child: _EarningsSummary(summary: summary),
                ),
              ),
              DecoratedBox(
                decoration: BoxDecoration(
                  color: surface,
                  borderRadius: const BorderRadius.vertical(
                    top: Radius.circular(24),
                  ),
                ),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 560),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 22, 20, 32),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _EarningsChart(bundle: bundle),
                          if (bundle.earnings.isNotEmpty) ...[
                            const SizedBox(height: 16),
                            const Divider(height: 1),
                            ExpansionTile(
                              tilePadding: EdgeInsets.zero,
                              title: const Text(
                                'Chi tiết nhiệm vụ',
                                style: TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              subtitle: Text('${bundle.earnings.length} khoản'),
                              expandedCrossAxisAlignment:
                                  CrossAxisAlignment.stretch,
                              children: bundle.earnings
                                  .map(_EarningRow.new)
                                  .toList(),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _EarningsSummary extends StatelessWidget {
  const _EarningsSummary({required this.summary});

  final DriverEarningSummary summary;

  @override
  Widget build(BuildContext context) {
    final period = _vietnamTime(summary.periodStart);
    final amounts = [
      _SummaryAmount(label: 'Chờ duyệt', amount: summary.pendingAmount),
      _SummaryAmount(label: 'Đã duyệt', amount: summary.approvedAmount),
      _SummaryAmount(label: 'Đã trả', amount: summary.paidAmount),
    ];

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Tổng thu nhập tháng ${period.month}',
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: AppColors.primarySoft,
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _currency(summary.totalAmount),
            textAlign: TextAlign.center,
            style: AppTheme.numStyle(
              color: Colors.white,
              fontSize: 40,
              height: 1.16,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            '${summary.deliveryCount} nhiệm vụ đã ghi nhận',
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: AppColors.primaryBorder,
              fontSize: 13,
            ),
          ),
          const SizedBox(height: 18),
          DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 8),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final scaledLabel = MediaQuery.textScalerOf(
                    context,
                  ).scale(12);
                  final compact = constraints.maxWidth < 252 * scaledLabel / 12;
                  if (compact) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      spacing: 10,
                      children: amounts,
                    );
                  }
                  return IntrinsicHeight(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final (index, amount) in amounts.indexed) ...[
                          if (index > 0)
                            VerticalDivider(
                              width: 1,
                              color: Colors.white.withValues(alpha: 0.20),
                            ),
                          Expanded(child: amount),
                        ],
                      ],
                    ),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

enum _EarningsChartMode { daily, cumulative }

class _EarningsChart extends StatefulWidget {
  const _EarningsChart({required this.bundle});

  final DriverEarningsBundle bundle;

  @override
  State<_EarningsChart> createState() => _EarningsChartState();
}

class _EarningsChartState extends State<_EarningsChart> {
  _EarningsChartMode _mode = _EarningsChartMode.daily;

  @override
  Widget build(BuildContext context) {
    final bundle = widget.bundle;
    final start = _vietnamTime(bundle.summary.periodStart);
    final end = _vietnamTime(bundle.summary.periodEnd);
    final firstDay = DateTime.utc(start.year, start.month, start.day);
    final lastDay = DateTime.utc(end.year, end.month, end.day);
    final totalsByDay = <int, double>{};
    for (final earning in bundle.earnings) {
      if (earning.completedAt.isBefore(bundle.summary.periodStart) ||
          earning.completedAt.isAfter(bundle.summary.periodEnd) ||
          !const {'PENDING', 'APPROVED', 'PAID'}.contains(earning.status)) {
        continue;
      }
      final completed = _vietnamTime(earning.completedAt);
      final day = DateTime.utc(completed.year, completed.month, completed.day);
      final index = day.difference(firstDay).inDays;
      totalsByDay.update(
        index,
        (total) => total + earning.netAmount,
        ifAbsent: () => earning.netAmount,
      );
    }
    if (totalsByDay.isEmpty) return const _EmptyEarnings();

    var total = 0.0;
    final spots = List.generate(lastDay.difference(firstDay).inDays + 1, (
      index,
    ) {
      final amount = totalsByDay[index] ?? 0;
      total += amount;
      return FlSpot(
        index.toDouble(),
        _mode == _EarningsChartMode.daily ? amount.toDouble() : total,
      );
    });
    final modeLabel = _mode == _EarningsChartMode.daily
        ? 'theo ngày'
        : 'lũy kế';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Biểu đồ thu nhập (${bundle.summary.currency})',
          style: Theme.of(context).textTheme.titleSmall,
        ),
        const SizedBox(height: 6),
        SizedBox(
          width: double.infinity,
          child: SegmentedButton<_EarningsChartMode>(
            segments: const [
              ButtonSegment(
                value: _EarningsChartMode.daily,
                label: Text('Theo ngày'),
              ),
              ButtonSegment(
                value: _EarningsChartMode.cumulative,
                label: Text('Lũy kế'),
              ),
            ],
            showSelectedIcon: false,
            selected: {_mode},
            onSelectionChanged: (selection) {
              setState(() => _mode = selection.single);
            },
          ),
        ),
        const SizedBox(height: 14),
        Semantics(
          label:
              'Biểu đồ thu nhập $modeLabel, '
              '${_chartDate.format(firstDay)} đến ${_chartDate.format(lastDay)}. '
              'Tổng ${_currency(total)}.',
          child: SizedBox(
            height: 190,
            child: LineChart(_lineChartData(spots, firstDay)),
          ),
        ),
      ],
    );
  }
}

final _chartDate = DateFormat('dd/MM');
final _chartAmount = NumberFormat('0.#', 'vi_VN');

LineChartData _lineChartData(List<FlSpot> spots, DateTime firstDay) {
  final min = spots.fold(0.0, (value, spot) => math.min(value, spot.y));
  final max = spots.fold(0.0, (value, spot) => math.max(value, spot.y));
  final targetStep = math.max((max - min) / 3, 1);
  final unit = math.pow(10, (math.log(targetStep) / math.ln10).floor());
  final step =
      (const [1, 2, 5, 10].firstWhere((factor) => factor * unit >= targetStep) *
              unit)
          .toDouble();
  final lastIndex = spots.length - 1;
  final dateLabels = {
    0,
    (lastIndex / 3).round(),
    (lastIndex * 2 / 3).round(),
    lastIndex,
  };
  const axisStyle = TextStyle(fontSize: 11, color: AppColors.textSecondary);
  String labelForDay(double index) =>
      _chartDate.format(firstDay.add(Duration(days: index.round())));

  return LineChartData(
    minX: 0,
    maxX: math.max(1, lastIndex).toDouble(),
    minY: (min / step).floor() * step,
    maxY: min == max ? step : (max / step).ceil() * step,
    gridData: FlGridData(
      drawVerticalLine: false,
      horizontalInterval: step,
      getDrawingHorizontalLine: (_) => const FlLine(color: AppColors.divider),
    ),
    borderData: FlBorderData(show: false),
    titlesData: FlTitlesData(
      topTitles: const AxisTitles(),
      rightTitles: const AxisTitles(),
      leftTitles: AxisTitles(
        sideTitles: SideTitles(
          showTitles: true,
          reservedSize: 46,
          interval: step,
          getTitlesWidget: (value, meta) => SideTitleWidget(
            meta: meta,
            space: 6,
            child: Text(_axisAmount(value), style: axisStyle),
          ),
        ),
      ),
      bottomTitles: AxisTitles(
        sideTitles: SideTitles(
          showTitles: true,
          reservedSize: 24,
          interval: 1,
          getTitlesWidget: (value, meta) {
            if (!dateLabels.contains(value.toInt())) {
              return const SizedBox.shrink();
            }
            return SideTitleWidget(
              meta: meta,
              space: 6,
              fitInside: SideTitleFitInsideData.fromTitleMeta(meta),
              child: Text(labelForDay(value), style: axisStyle),
            );
          },
        ),
      ),
    ),
    lineBarsData: [
      LineChartBarData(
        spots: spots,
        color: AppColors.primary,
        barWidth: 2.5,
        isStrokeCapRound: true,
        dotData: FlDotData(show: spots.length <= 7),
      ),
    ],
    lineTouchData: LineTouchData(
      touchTooltipData: LineTouchTooltipData(
        fitInsideHorizontally: true,
        fitInsideVertically: true,
        getTooltipColor: (_) => AppColors.primaryDark,
        getTooltipItems: (points) => points.map((point) {
          return LineTooltipItem(
            '${labelForDay(point.x)}\n${_currency(point.y)}',
            const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
          );
        }).toList(),
      ),
    ),
  );
}

String _axisAmount(double value) {
  if (value.abs() >= 1000000) {
    return '${_chartAmount.format(value / 1000000)} tr';
  }
  if (value.abs() >= 1000) return '${_chartAmount.format(value / 1000)}k';
  return value.toStringAsFixed(0);
}

class _SummaryAmount extends StatelessWidget {
  const _SummaryAmount({required this.label, required this.amount});
  final String label;
  final double amount;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 9),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: TextStyle(color: AppColors.primarySoft, fontSize: 12),
          ),
          const SizedBox(height: 3),
          Text(
            _compactCurrency(amount),
            style: AppTheme.numStyle(
              color: Colors.white,
              fontSize: 14,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ),
    );
  }
}

class _EarningRow extends StatelessWidget {
  const _EarningRow(this.earning);
  final DriverEarningModel earning;

  @override
  Widget build(BuildContext context) {
    final meta = _statusMeta(earning.status);
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 15),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AppColors.divider)),
      ),
      child: Row(
        children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: meta.color.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(meta.icon, color: meta.color, size: 21),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  earning.orderCode ?? 'Đơn giao hàng',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '${earning.distanceKm.toStringAsFixed(1)} km · ${_date(earning.completedAt)}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                _currency(earning.netAmount),
                style: AppTheme.numStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                meta.label,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: meta.color,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _EmptyEarnings extends StatelessWidget {
  const _EmptyEarnings();
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(vertical: 42, horizontal: 24),
    child: const Column(
      children: [
        Icon(Icons.receipt_long_outlined, size: 40, color: AppColors.textHint),
        SizedBox(height: 12),
        Text(
          'Chưa có thu nhập được ghi nhận',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        SizedBox(height: 5),
        Text(
          'Khoản thu nhập sẽ xuất hiện sau khi một nhiệm vụ giao hàng được hoàn tất.',
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 12,
            height: 1.4,
            color: AppColors.textSecondary,
          ),
        ),
      ],
    ),
  );
}

class _EarningsSkeleton extends StatelessWidget {
  const _EarningsSkeleton();
  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.all(16),
    children: [
      Container(
        height: 190,
        decoration: BoxDecoration(
          color: AppColors.surfaceVariant,
          borderRadius: BorderRadius.circular(8),
        ),
      ),
      const SizedBox(height: 22),
      for (var i = 0; i < 4; i++) ...[
        Container(
          height: 68,
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: AppColors.divider)),
          ),
        ),
      ],
    ],
  );
}

class _EarningsError extends StatelessWidget {
  const _EarningsError();
  @override
  Widget build(BuildContext context) => ListView(
    physics: const AlwaysScrollableScrollPhysics(),
    children: [
      const SizedBox(height: 140),
      const Icon(
        Icons.cloud_off_outlined,
        size: 42,
        color: AppColors.textSecondary,
      ),
      const SizedBox(height: 12),
      const Text(
        'Không tải được dữ liệu thu nhập',
        textAlign: TextAlign.center,
        style: TextStyle(fontWeight: FontWeight.w700),
      ),
      const SizedBox(height: 8),
      const Text(
        'Kiểm tra kết nối rồi kéo xuống để tải lại.',
        textAlign: TextAlign.center,
      ),
    ],
  );
}

({String label, Color color, IconData icon}) _statusMeta(String status) =>
    switch (status) {
      'APPROVED' => (
        label: 'Đã duyệt',
        color: AppColors.primary,
        icon: Icons.verified_outlined,
      ),
      'PAID' => (
        label: 'Đã trả',
        color: AppColors.success,
        icon: Icons.task_alt_rounded,
      ),
      'CANCELLED' => (
        label: 'Đã hủy',
        color: AppColors.error,
        icon: Icons.block_rounded,
      ),
      _ => (
        label: 'Chờ duyệt',
        color: AppColors.warning,
        icon: Icons.schedule_rounded,
      ),
    };

DateTime _vietnamTime(DateTime value) =>
    value.toUtc().add(AppFormatters.vietnamUtcOffset);
String _date(DateTime value) =>
    DateFormat('dd/MM · HH:mm').format(_vietnamTime(value));
String _compactCurrency(double value) => value >= 1000000
    ? '${(value / 1000000).toStringAsFixed(1)} tr'
    : '${(value / 1000).round()}k';
String _currency(double value) => AppFormatters.currency(value);
