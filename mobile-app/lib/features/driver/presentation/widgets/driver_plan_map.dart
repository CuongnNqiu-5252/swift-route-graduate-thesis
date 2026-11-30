import 'dart:async';
import 'dart:math';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:swiftroute_app/config/goong_config.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/features/driver/application/driver_route_work.dart';
import 'package:swiftroute_app/features/driver/data/models/dispatch_plan_model.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';

class DriverPlanMap extends StatefulWidget {
  const DriverPlanMap({
    super.key,
    this.plan,
    required this.stops,
    this.selectedId,
    this.driverPosition,
    this.onStopSelected,
    this.bottomInset = 0,
  });

  final DispatchPlanModel? plan;
  final List<OrderModel> stops;
  final String? selectedId;
  final LatLng? driverPosition;
  final ValueChanged<String>? onStopSelected;
  final double bottomInset;

  @override
  State<DriverPlanMap> createState() => _DriverPlanMapState();
}

class _DriverPlanMapState extends State<DriverPlanMap> {
  MapLibreMapController? _controller;
  Symbol? _driverSymbol;
  List<Symbol> _stopSymbols = [];
  List<OrderModel>? _drawnStops;
  String? _drawnSelection;
  String? _drawnWaypoints;
  LatLng? _drawnDriver;
  bool _ready = false;
  bool _rendering = false;
  bool _pending = false;
  bool _focusPending = true;
  bool _overview = true;

  @override
  void didUpdateWidget(covariant DriverPlanMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.plan?.planId != widget.plan?.planId) {
      _overview = true;
      _focusPending = true;
    } else if (oldWidget.selectedId != widget.selectedId) {
      _overview = false;
      _focusPending = true;
    }
    unawaited(_render());
  }

  Future<Uint8List> _icon(IconData icon, Color color) async {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(1, 1, 34, 34),
        const Radius.circular(9),
      ),
      Paint()..color = Colors.white,
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(3, 3, 30, 30),
        const Radius.circular(7),
      ),
      Paint()..color = color,
    );
    final glyph = TextPainter(
      text: TextSpan(
        text: String.fromCharCode(icon.codePoint),
        style: TextStyle(
          fontSize: 19,
          color: Colors.white,
          fontFamily: icon.fontFamily,
          package: icon.fontPackage,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    glyph.paint(
      canvas,
      Offset((36 - glyph.width) / 2, (36 - glyph.height) / 2),
    );
    glyph.dispose();
    final picture = recorder.endRecording();
    final image = await picture.toImage(36, 36);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    picture.dispose();
    return data!.buffer.asUint8List();
  }

  Future<void> _loadStyle() async {
    final controller = _controller;
    if (controller == null) return;
    _ready = false;
    _stopSymbols = [];
    _driverSymbol = null;
    _drawnStops = null;
    _drawnWaypoints = null;
    _drawnDriver = null;
    _focusPending = true;
    try {
      await controller.addImage(
        'depot',
        await _icon(Icons.warehouse_outlined, AppColors.textSecondary),
      );
      await controller.addImage(
        'driver',
        await _icon(Icons.navigation_rounded, AppColors.primaryDark),
      );
      await controller.addImage(
        'stop',
        await _icon(Icons.place_rounded, AppColors.primary),
      );
      await controller.addImage(
        'selected-stop',
        await _icon(Icons.place_rounded, AppColors.primaryDark),
      );
      await controller.addImage(
        'completed-stop',
        await _icon(Icons.check_rounded, AppColors.success),
      );
      await controller.setSymbolIconAllowOverlap(true);
      if (!mounted || _controller != controller) return;
      _ready = true;
      await _render();
    } catch (error) {
      debugPrint('Driver map style: $error');
    }
  }

  Future<void> _render() async {
    _pending = true;
    final controller = _controller;
    if (controller == null || !_ready || _rendering) return;
    _rendering = true;
    try {
      while (mounted && _ready && _pending) {
        _pending = false;
        final stops = widget.stops;
        final selected = widget.selectedId;
        final plan = widget.plan;
        final driver = widget.driverPosition;
        final positions = <LatLng>[];
        final markers = <SymbolOptions>[];
        final metadata = <Map<String, dynamic>>[];
        final depots = <LatLng>{};
        for (final order in stops) {
          final pickup = DriverRouteWork.coordinates(
            order.pickupLat,
            order.pickupLng,
          );
          if (pickup != null && depots.add(pickup)) {
            positions.add(pickup);
            markers.add(SymbolOptions(geometry: pickup, iconImage: 'depot'));
            metadata.add({});
          }
          final destination = DriverRouteWork.stopPosition(order);
          if (destination == null) continue;
          positions.add(destination);
          markers.add(
            SymbolOptions(
              geometry: destination,
              iconImage:
                  order.deliveryTaskStatus == DeliveryTaskStatus.completed
                  ? 'completed-stop'
                  : order.id == selected
                  ? 'selected-stop'
                  : 'stop',
            ),
          );
          metadata.add({'order_id': order.id});
        }
        if (_drawnStops == null ||
            !listEquals(_drawnStops, stops) ||
            _drawnSelection != selected) {
          await controller.removeSymbols(_stopSymbols);
          _stopSymbols = markers.isEmpty
              ? []
              : await controller.addSymbols(markers, metadata);
          _drawnStops = stops;
          _drawnSelection = selected;
        }
        if (_drawnWaypoints != plan?.routeWaypoints) {
          await controller.clearLines();
          final segments = plan?.roadSegments ?? const <List<LatLng>>[];
          if (segments.isNotEmpty) {
            await controller.addLines([
              for (final segment in segments)
                LineOptions(
                  geometry: segment,
                  lineColor: '#1d4ed8',
                  lineWidth: 4,
                  lineOpacity: 0.85,
                ),
            ]);
          }
          _drawnWaypoints = plan?.routeWaypoints;
        }
        if (_drawnDriver != driver) {
          if (driver != null) {
            if (_driverSymbol == null) {
              _driverSymbol = await controller.addSymbol(
                SymbolOptions(geometry: driver, iconImage: 'driver'),
              );
            } else {
              await controller.updateSymbol(
                _driverSymbol!,
                SymbolOptions(geometry: driver),
              );
            }
          } else if (_driverSymbol != null) {
            await controller.removeSymbol(_driverSymbol!);
            _driverSymbol = null;
          }
          _drawnDriver = driver;
        }
        if (_focusPending && mounted && !_pending) {
          _focusPending = false;
          final order = stops.where((stop) => stop.id == selected).firstOrNull;
          final point = order == null
              ? null
              : DriverRouteWork.stopPosition(order);
          if ((!_overview || plan == null) && point != null) {
            await controller.animateCamera(
              CameraUpdate.newLatLngZoom(point, 15.6),
              duration: const Duration(milliseconds: 500),
            );
          } else if (positions.isNotEmpty) {
            final south = positions
                .map((point) => point.latitude)
                .reduce((a, b) => a < b ? a : b);
            final north = positions
                .map((point) => point.latitude)
                .reduce((a, b) => a > b ? a : b);
            final west = positions
                .map((point) => point.longitude)
                .reduce((a, b) => a < b ? a : b);
            final east = positions
                .map((point) => point.longitude)
                .reduce((a, b) => a > b ? a : b);
            final camera = south == north && west == east
                ? CameraUpdate.newLatLngZoom(positions.first, 15.6)
                : CameraUpdate.newLatLngBounds(
                    LatLngBounds(
                      southwest: LatLng(south, west),
                      northeast: LatLng(north, east),
                    ),
                    left: 42,
                    right: 42,
                    top: 48,
                    bottom: widget.bottomInset + 28,
                  );
            await controller.animateCamera(
              camera,
              duration: const Duration(milliseconds: 500),
            );
          }
        }
      }
    } catch (error) {
      if (mounted) debugPrint('Driver map: $error');
    } finally {
      _rendering = false;
    }
  }

  void _onSymbolTapped(Symbol symbol) {
    if (symbol.data?['order_id'] case final String orderId) {
      widget.onStopSelected?.call(orderId);
    }
  }

  @override
  void dispose() {
    _ready = false;
    _controller?.onSymbolTapped.remove(_onSymbolTapped);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final point = widget.stops
        .map(DriverRouteWork.stopPosition)
        .whereType<LatLng>()
        .firstOrNull;
    if (point == null) {
      return const ColoredBox(
        color: AppColors.surface,
        child: Center(child: Text('Chưa có tọa độ điểm giao')),
      );
    }
    return Stack(
      fit: StackFit.expand,
      children: [
        MapLibreMap(
          initialCameraPosition: CameraPosition(target: point, zoom: 14),
          styleString: GoongConfig.hasValidMapKey
              ? GoongConfig.vectorStyleUrl
              : 'https://demotiles.maplibre.org/style.json',
          onMapCreated: (controller) {
            _controller = controller;
            controller.onSymbolTapped.add(_onSymbolTapped);
          },
          onStyleLoadedCallback: _loadStyle,
          compassEnabled: false,
          attributionButtonMargins: Point(8, widget.bottomInset + 8),
        ),
        if (widget.plan != null)
          Positioned(
            right: 12,
            top: 12,
            child: IconButton.filled(
              tooltip: 'Xem toàn tuyến',
              onPressed: () {
                _overview = true;
                _focusPending = true;
                unawaited(_render());
              },
              icon: const Icon(Icons.fit_screen_outlined),
            ),
          ),
      ],
    );
  }
}
