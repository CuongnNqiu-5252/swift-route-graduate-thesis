import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_colors.dart';
import '../providers/auth_provider.dart';

/// Formats raw numeric input into `XXXX - XXXX - XXXX` (up to 12 digits) while typing or pasting.
class _TwelveDigitActivationFormatter extends TextInputFormatter {
  const _TwelveDigitActivationFormatter();

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final digitsOnly = newValue.text.replaceAll(RegExp(r'\D'), '');
    final capped = digitsOnly.length > 12
        ? digitsOnly.substring(0, 12)
        : digitsOnly;
    final buffer = StringBuffer();
    for (var i = 0; i < capped.length; i++) {
      if (i > 0 && i % 4 == 0) {
        buffer.write(' - ');
      }
      buffer.write(capped[i]);
    }
    final formatted = buffer.toString();
    return TextEditingValue(
      text: formatted,
      selection: TextSelection.collapsed(offset: formatted.length),
    );
  }
}

class DriverActivationScreen extends ConsumerStatefulWidget {
  const DriverActivationScreen({super.key});

  @override
  ConsumerState<DriverActivationScreen> createState() =>
      _DriverActivationScreenState();
}

class _DriverActivationScreenState
    extends ConsumerState<DriverActivationScreen> {
  final _formKey = GlobalKey<FormState>();
  final _codeController = TextEditingController();
  bool _isSubmitting = false;
  String? _error;

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  String _rawDigits(String value) => value.replaceAll(RegExp(r'\D'), '');

  Future<void> _submitActivation() async {
    if (_isSubmitting) return;
    if (!_formKey.currentState!.validate()) return;

    final digits = _rawDigits(_codeController.text);
    setState(() {
      _isSubmitting = true;
      _error = null;
    });

    try {
      final success = await ref
          .read(authProvider.notifier)
          .activateWithCode(digits);
      if (!mounted) return;
      if (!success && ref.read(authProvider).errorMessage == null) {
        setState(() {
          _error = 'Không thể kích hoạt ứng dụng. Vui lòng thử lại.';
        });
      }
    } finally {
      if (mounted) {
        setState(() => _isSubmitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final error =
        _error ?? ref.watch(authProvider.select((state) => state.errorMessage));

    return Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(
                          Icons.route_rounded,
                          size: 28,
                          color: AppColors.primary,
                        ),
                        const SizedBox(width: 10),
                        Flexible(
                          child: Text(
                            'SwiftRoute Driver',
                            style: textTheme.titleMedium?.copyWith(
                              color: AppColors.textPrimary,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 24),
                    Text(
                      'Kích hoạt tài xế',
                      style: textTheme.headlineMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                        color: AppColors.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 20),
                    TextFormField(
                      controller: _codeController,
                      enabled: !_isSubmitting,
                      keyboardType: TextInputType.number,
                      textInputAction: TextInputAction.done,
                      inputFormatters: const [
                        _TwelveDigitActivationFormatter(),
                      ],
                      onChanged: (_) {
                        ref.read(authProvider.notifier).clearError();
                        if (_error != null) {
                          setState(() => _error = null);
                        }
                      },
                      onFieldSubmitted: (_) => _submitActivation(),
                      style: textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                        fontFeatures: const [FontFeature.tabularFigures()],
                        color: AppColors.textPrimary,
                      ),
                      decoration: InputDecoration(
                        labelText: 'Mã kích hoạt 12 chữ số',
                        filled: true,
                        fillColor: AppColors.card,
                      ),
                      validator: (value) {
                        final digits = _rawDigits(value ?? '');
                        if (digits.isEmpty) {
                          return 'Vui lòng nhập mã kích hoạt được cấp';
                        }
                        if (digits.length != 12) {
                          return 'Mã kích hoạt phải gồm đúng 12 chữ số';
                        }
                        return null;
                      },
                    ),
                    const SizedBox(height: 16),
                    if (error != null) ...[
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: AppColors.errorSoft,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: AppColors.errorBorder),
                        ),
                        child: Semantics(
                          liveRegion: true,
                          child: Text(
                            error,
                            style: textTheme.bodyMedium?.copyWith(
                              color: AppColors.errorDark,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    FilledButton(
                      onPressed: _isSubmitting ? null : _submitActivation,
                      style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(52),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 14,
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                      child: _isSubmitting
                          ? const Text('Đang kích hoạt…')
                          : const Text('Kích hoạt ứng dụng'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
