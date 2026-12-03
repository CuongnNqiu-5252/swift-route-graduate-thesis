import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:signature/signature.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/features/driver/data/models/delivery_proof_config_model.dart';

class DriverSignatureField extends StatelessWidget {
  const DriverSignatureField({
    super.key,
    required this.policy,
    required this.png,
    required this.onChanged,
    required this.enabled,
  });

  final ProofPolicy policy;
  final Uint8List? png;
  final ValueChanged<Uint8List?> onChanged;
  final bool enabled;

  Future<void> _sign(BuildContext context) async {
    final result = await showDialog<Uint8List>(
      context: context,
      builder: (_) => const _SignaturePadDialog(),
    );
    if (context.mounted && result != null) onChanged(result);
  }

  @override
  Widget build(BuildContext context) {
    final bytes = png;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          policy.isRequired
              ? 'Chữ ký người nhận (bắt buộc)'
              : 'Chữ ký người nhận (tùy chọn)',
          style: Theme.of(context).textTheme.titleSmall,
        ),
        const SizedBox(height: 8),
        if (bytes != null)
          OutlinedButton(
            onPressed: !enabled
                ? null
                : () => showDialog<void>(
                    context: context,
                    builder: (_) => AlertDialog(
                      title: const Text('Xem trước chữ ký'),
                      content: Image.memory(bytes, fit: BoxFit.contain),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.of(context).pop(),
                          child: const Text('Đóng'),
                        ),
                      ],
                    ),
                  ),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Column(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: ColoredBox(
                      color: Colors.white,
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxHeight: 180),
                        child: Image.memory(
                          bytes,
                          width: double.infinity,
                          fit: BoxFit.contain,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  const Text('Xem trước chữ ký'),
                ],
              ),
            ),
          ),
        Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            TextButton.icon(
              onPressed: enabled ? () => _sign(context) : null,
              icon: const Icon(Icons.draw_outlined),
              label: Text(bytes == null ? 'Mở khung ký' : 'Ký lại'),
            ),
            if (bytes != null)
              TextButton(
                onPressed: enabled ? () => onChanged(null) : null,
                child: const Text('Xóa chữ ký'),
              ),
          ],
        ),
      ],
    );
  }
}

class _SignaturePadDialog extends StatefulWidget {
  const _SignaturePadDialog();

  @override
  State<_SignaturePadDialog> createState() => _SignaturePadDialogState();
}

class _SignaturePadDialogState extends State<_SignaturePadDialog> {
  final _controller = SignatureController(
    penStrokeWidth: 3,
    penColor: AppColors.textPrimary,
    exportBackgroundColor: Colors.white,
  );
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || _controller.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final png = await _controller.toPngBytes();
      if (png == null || png.isEmpty) throw StateError('Empty signature');
      if (mounted) Navigator.of(context).pop(png);
    } catch (_) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = 'Chưa lưu được chữ ký. Vui lòng ký lại hoặc thử lưu lại.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_saving,
      child: Dialog.fullscreen(
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Chữ ký người nhận'),
            automaticallyImplyLeading: false,
            leading: IconButton(
              tooltip: 'Đóng',
              onPressed: _saving ? null : () => Navigator.of(context).pop(),
              icon: const Icon(Icons.close_rounded),
            ),
          ),
          body: SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        border: Border.all(color: AppColors.divider),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(1),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(7),
                          child: AbsorbPointer(
                            absorbing: _saving,
                            child: Signature(
                              controller: _controller,
                              backgroundColor: Colors.white,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _error!,
                      style: const TextStyle(color: AppColors.error),
                    ),
                  ],
                  const SizedBox(height: 12),
                  ListenableBuilder(
                    listenable: _controller,
                    builder: (context, _) => Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        TextButton(
                          onPressed: _saving || _controller.isEmpty
                              ? null
                              : _controller.clear,
                          child: const Text('Xóa'),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: _saving || _controller.isEmpty
                              ? null
                              : _save,
                          child: const Text('Xác nhận'),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
