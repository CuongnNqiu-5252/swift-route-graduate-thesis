import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/core/utils/formatters.dart';
import 'package:swiftroute_app/core/utils/location_helper.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/delivery_confirmation_evidence.dart';
import 'package:swiftroute_app/features/driver/data/pending_camera_capture.dart';
import 'package:swiftroute_app/features/driver/presentation/widgets/driver_signature_field.dart';
import 'package:swiftroute_app/features/order/data/datasources/order_remote_data_source.dart';
import 'package:swiftroute_app/features/order/data/models/order_model.dart';

class DriverIncidentSheet extends ConsumerStatefulWidget {
  const DriverIncidentSheet({
    super.key,
    required this.order,
    this.initialPhoto,
  });

  final OrderModel order;
  final XFile? initialPhoto;

  static Future<void> show(
    BuildContext context,
    OrderModel order, {
    XFile? initialPhoto,
  }) {
    return showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      enableDrag: false,
      isDismissible: false,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => DriverIncidentSheet(
        order: order,
        initialPhoto: initialPhoto,
      ),
    );
  }

  @override
  ConsumerState<DriverIncidentSheet> createState() =>
      _DriverIncidentSheetState();
}

class _FailureReasonOption {
  const _FailureReasonOption({
    required this.code,
    required this.label,
    required this.icon,
    required this.color,
    this.subtitle,
  });

  final String code;
  final String label;
  final String? subtitle;
  final IconData icon;
  final Color color;
}

class _DriverIncidentSheetState extends ConsumerState<DriverIncidentSheet> {
  String _selectedType = 'CUSTOMER_UNREACHABLE';
  final _notesController = TextEditingController();
  bool _isSubmitting = false;

  Uint8List? _evidenceImageBytes;
  String? _evidenceFileName;
  String? _uploadedEvidenceUrl;
  Uint8List? _signaturePng;
  bool _isUploadingImage = false;
  String? _errorText;

  bool get _busy => _isSubmitting || _isUploadingImage;

  static const _failureOptions = [
    _FailureReasonOption(
      code: 'CUSTOMER_UNREACHABLE',
      label: 'Khách không nghe máy / Vắng mặt',
      icon: Icons.phone_missed_rounded,
      color: AppColors.warning,
    ),
    _FailureReasonOption(
      code: 'WRONG_ADDRESS',
      label: 'Sai địa chỉ / Điểm giao đóng cửa',
      icon: Icons.wrong_location_rounded,
      color: AppColors.textSecondary,
    ),
    _FailureReasonOption(
      code: 'REFUSED_BY_RECIPIENT',
      label: 'Khách từ chối nhận hàng',
      subtitle: 'Đơn tự động chuyển sang hoàn về kho',
      icon: Icons.cancel_outlined,
      color: AppColors.error,
    ),
    _FailureReasonOption(
      code: 'PACKAGE_DAMAGED',
      label: 'Hàng hóa bị hư hỏng',
      subtitle: 'Đơn tự động chuyển sang hoàn về kho',
      icon: Icons.broken_image_rounded,
      color: AppColors.error,
    ),
    _FailureReasonOption(
      code: 'OTHER',
      label: 'Lý do khác',
      icon: Icons.warning_amber_rounded,
      color: AppColors.textSecondary,
    ),
  ];

  @override
  void initState() {
    super.initState();
    final initial = widget.initialPhoto;
    if (initial != null) {
      Future.microtask(() => _loadAndUploadPickedFile(initial));
    }
  }

  @override
  void dispose() {
    _notesController.dispose();
    super.dispose();
  }

  bool get _isImmediateReturn =>
      _selectedType == 'REFUSED_BY_RECIPIENT' ||
      _selectedType == 'PACKAGE_DAMAGED';

  Future<void> _loadAndUploadPickedFile(XFile picked) async {
    if (!mounted) return;
    setState(() {
      _isUploadingImage = true;
      _errorText = null;
    });
    try {
      final bytes = await picked.readAsBytes();
      if (!mounted) return;
      setState(() {
        _evidenceImageBytes = bytes;
        _evidenceFileName = picked.name;
        _uploadedEvidenceUrl = null;
      });
      await _uploadPhoto();
    } catch (_) {
      if (mounted) {
        setState(() => _errorText = 'Chưa tải được ảnh. Vui lòng thử lại.');
      }
    } finally {
      if (mounted) setState(() => _isUploadingImage = false);
    }
  }

  Future<void> _pickAndUploadImage(ImageSource source) async {
    if (_busy) return;
    setState(() {
      _isUploadingImage = true;
      _errorText = null;
    });
    try {
      if (source == ImageSource.camera) {
        await PendingCameraCapture.save(
          kind: PendingCameraCapture.kindIncident,
          orderId: widget.order.id,
        );
      }
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: source,
        imageQuality: 80,
        maxWidth: 1600,
      );
      await PendingCameraCapture.clear();
      if (picked == null) return;

      final bytes = await picked.readAsBytes();
      if (!mounted) return;
      setState(() {
        _evidenceImageBytes = bytes;
        _evidenceFileName = picked.name;
        _uploadedEvidenceUrl = null;
      });
      await _uploadPhoto();
    } catch (_) {
      await PendingCameraCapture.clear();
      if (mounted) {
        setState(() => _errorText = 'Chưa tải được ảnh. Vui lòng thử lại.');
      }
    } finally {
      if (mounted) setState(() => _isUploadingImage = false);
    }
  }

  Future<String> _uploadPhoto() async {
    final url = await ref
        .read(orderRemoteDataSourceProvider)
        .uploadEvidenceImage(
          bytes: _evidenceImageBytes!,
          fileName: _evidenceFileName!,
          folder: 'incidents',
        );
    if (mounted) setState(() => _uploadedEvidenceUrl = url);
    return url;
  }

  Future<void> _submitIncident() async {
    if (_busy) return;
    final config = ref
        .read(deliveryProofConfigProvider(widget.order.tenantId))
        .asData
        ?.value;
    if (config == null) return;
    final notePolicy = config.failedNotePolicy;
    final photoPolicy = config.failedPhotoPolicy;
    final signaturePolicy = config.failedSignaturePolicy;
    final notes = _notesController.text.trim();
    final signature = signaturePolicy.isEnabled ? _signaturePng : null;
    if (notePolicy.isRequired && notes.isEmpty) {
      setState(() => _errorText = 'Vui lòng nhập ghi chú giao hàng.');
      return;
    }
    if (photoPolicy.isRequired && _evidenceImageBytes == null) {
      setState(
        () => _errorText = 'Vui lòng đính kèm ảnh bằng chứng giao hàng.',
      );
      return;
    }
    if (signaturePolicy.isRequired && signature == null) {
      setState(() => _errorText = 'Vui lòng thu thập chữ ký người nhận.');
      return;
    }

    FocusScope.of(context).unfocus();
    setState(() {
      _isSubmitting = true;
      _errorText = null;
    });
    try {
      final location = await LocationHelper.getCurrentPosition();
      if (!mounted) return;
      if (signature != null && location == null) {
        setState(
          () => _errorText =
              'Chưa lấy được vị trí. Bật GPS và cấp quyền vị trí, sau đó thử lại.',
        );
        return;
      }
      final photo = photoPolicy.isEnabled && _evidenceImageBytes != null
          ? _uploadedEvidenceUrl ?? await _uploadPhoto()
          : null;
      if (!mounted) return;

      await ref
          .read(orderRemoteDataSourceProvider)
          .reportOperationalIncident(
            orderId: widget.order.id,
            incidentType: _selectedType,
            notes: notePolicy.isEnabled && notes.isNotEmpty ? notes : null,
            evidenceUrls: photo == null ? null : [photo],
            deliveryProof: DeliveryConfirmationEvidence(
              latitude: location?.latitude,
              longitude: location?.longitude,
              signaturePng: signature,
            ),
          );

      await ref.read(driverOrdersProvider.notifier).refreshOrders();

      if (mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              _isImmediateReturn
                  ? 'Đơn ${widget.order.displayCode} đã chuyển sang chờ hoàn về kho.'
                  : 'Đã ghi nhận giao chưa thành công đơn ${widget.order.displayCode}.',
            ),
            backgroundColor: AppColors.accent,
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ref.invalidate(deliveryProofConfigProvider(widget.order.tenantId));
        setState(
          () => _errorText =
              'Chưa gửi được báo cáo: ${AppFormatters.errorMessage(e)}',
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    final configState = ref.watch(
      deliveryProofConfigProvider(widget.order.tenantId),
    );
    final config = configState.asData?.value;
    final photoPolicy = config?.failedPhotoPolicy;
    final notePolicy = config?.failedNotePolicy;
    final signaturePolicy = config?.failedSignaturePolicy;
    final sheet = Container(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.88,
      ),
      padding: EdgeInsets.only(
        bottom: bottomInset > 0 ? bottomInset + 12 : 16,
        top: 14,
        left: 20,
        right: 20,
      ),
      decoration: const BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.vertical(top: Radius.circular(10)),
      ),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: AppColors.surfaceVariant,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppColors.error.withValues(alpha: 0.1),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(
                    Icons.report_problem_rounded,
                    color: AppColors.error,
                    size: 24,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Giao không thành công',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                          color: AppColors.textPrimary,
                        ),
                      ),
                      Text(
                        '${widget.order.displayCode} · ${widget.order.deliveryAddress}',
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppColors.textSecondary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Chọn lý do không giao được:',
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 14,
                      ),
                    ),
                    const SizedBox(height: 8),
                    for (final opt in _failureOptions) _buildReasonTile(opt),
                    const SizedBox(height: 10),
                    if (config == null)
                      if (configState.hasError)
                        TextButton.icon(
                          onPressed: () => ref.invalidate(
                            deliveryProofConfigProvider(widget.order.tenantId),
                          ),
                          icon: const Icon(Icons.refresh_rounded),
                          label: const Text('Tải lại chính sách giao hàng'),
                        )
                      else
                        const LinearProgressIndicator(),
                    if (photoPolicy != null && photoPolicy.isEnabled) ...[
                      Text(
                        photoPolicy.isRequired
                            ? 'Ảnh bằng chứng (bắt buộc)'
                            : 'Ảnh bằng chứng (tùy chọn)',
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: _busy
                                  ? null
                                  : () =>
                                        _pickAndUploadImage(ImageSource.camera),
                              icon: const Icon(
                                Icons.camera_alt_outlined,
                                size: 18,
                              ),
                              label: const Text(
                                'Chụp ảnh bằng chứng',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(fontSize: 12),
                              ),
                              style: OutlinedButton.styleFrom(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 10,
                                  horizontal: 8,
                                ),
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(10),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: OutlinedButton.icon(
                              onPressed: _busy
                                  ? null
                                  : () => _pickAndUploadImage(
                                      ImageSource.gallery,
                                    ),
                              icon: const Icon(
                                Icons.photo_library_outlined,
                                size: 18,
                              ),
                              label: const Text(
                                'Chọn từ thư viện',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(fontSize: 12),
                              ),
                              style: OutlinedButton.styleFrom(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 10,
                                  horizontal: 8,
                                ),
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(10),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                      if (_isUploadingImage) ...[
                        const SizedBox(height: 8),
                        const Center(
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              ),
                              SizedBox(width: 8),
                              Text(
                                'Đang tải ảnh lên...',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: AppColors.textSecondary,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ] else if (_evidenceImageBytes != null) ...[
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            ClipRRect(
                              borderRadius: BorderRadius.circular(8),
                              child: Image.memory(
                                _evidenceImageBytes!,
                                width: 56,
                                height: 56,
                                fit: BoxFit.cover,
                              ),
                            ),
                            const SizedBox(width: 10),
                            Icon(
                              _uploadedEvidenceUrl == null
                                  ? Icons.error_outline
                                  : Icons.check_circle_rounded,
                              size: 16,
                              color: _uploadedEvidenceUrl == null
                                  ? AppColors.error
                                  : AppColors.success,
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                _uploadedEvidenceUrl == null
                                    ? 'Ảnh đang chờ tải lại'
                                    : 'Đã đính kèm ảnh bằng chứng',
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            if (!photoPolicy.isRequired)
                              IconButton(
                                onPressed: _busy
                                    ? null
                                    : () => setState(() {
                                        _evidenceImageBytes = null;
                                        _evidenceFileName = null;
                                        _uploadedEvidenceUrl = null;
                                        _errorText = null;
                                      }),
                                icon: const Icon(Icons.delete_outline),
                                tooltip: 'Xóa ảnh',
                              ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 10),
                    ],
                    if (notePolicy != null && notePolicy.isEnabled) ...[
                      TextField(
                        controller: _notesController,
                        enabled: !_isSubmitting,
                        maxLines: 2,
                        decoration: InputDecoration(
                          labelText: notePolicy.isRequired
                              ? 'Ghi chú chi tiết (bắt buộc)'
                              : 'Ghi chú cho điều phối (tuỳ chọn)',
                          hintText: 'VD: Khách hẹn giao lại sau 18h...',
                          hintStyle: const TextStyle(
                            fontSize: 12,
                            color: AppColors.textSecondary,
                          ),
                          filled: true,
                          fillColor: AppColors.card,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: const BorderSide(
                              color: AppColors.divider,
                            ),
                          ),
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 10,
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                    ],
                    if (signaturePolicy != null &&
                        signaturePolicy.isEnabled) ...[
                      DriverSignatureField(
                        policy: signaturePolicy,
                        png: _signaturePng,
                        enabled: !_busy,
                        onChanged: (png) => setState(() {
                          _signaturePng = png;
                          _errorText = null;
                        }),
                      ),
                    ],
                    const SizedBox(height: 8),
                  ],
                ),
              ),
            ),
            if (_errorText != null) ...[
              const SizedBox(height: 8),
              Semantics(
                liveRegion: true,
                child: Text(
                  _errorText!,
                  style: const TextStyle(color: AppColors.errorDark),
                ),
              ),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: _busy ? null : () => Navigator.of(context).pop(),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    child: const Text('Huỷ bỏ'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: FilledButton(
                    onPressed: _busy || config == null ? null : _submitIncident,
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    child: _isSubmitting
                        ? const SizedBox(
                            height: 20,
                            width: 20,
                            child: CircularProgressIndicator(
                              color: Colors.white,
                              strokeWidth: 2,
                            ),
                          )
                        : const Text(
                            'Xác nhận',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
    return PopScope(canPop: !_busy, child: sheet);
  }

  Widget _buildReasonTile(_FailureReasonOption opt) {
    final isSelected = _selectedType == opt.code;
    return InkWell(
      onTap: _busy ? null : () => setState(() => _selectedType = opt.code),
      borderRadius: BorderRadius.circular(8),
      child: Container(
        margin: const EdgeInsets.only(bottom: 6),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.error.withValues(alpha: 0.06)
              : AppColors.card,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? AppColors.error : AppColors.divider,
            width: isSelected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(opt.icon, color: opt.color, size: 20),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    opt.label,
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: isSelected
                          ? FontWeight.w700
                          : FontWeight.w500,
                      color: isSelected
                          ? AppColors.textPrimary
                          : AppColors.textSecondary,
                    ),
                  ),
                  if (opt.subtitle != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      opt.subtitle!,
                      style: const TextStyle(
                        fontSize: 11.5,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            Icon(
              isSelected
                  ? Icons.radio_button_checked_rounded
                  : Icons.radio_button_off_rounded,
              color: isSelected ? AppColors.error : AppColors.textHint,
              size: 20,
            ),
          ],
        ),
      ),
    );
  }
}
