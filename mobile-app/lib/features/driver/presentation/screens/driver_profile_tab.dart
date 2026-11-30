import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:swiftroute_app/core/theme/app_colors.dart';
import 'package:swiftroute_app/features/driver/application/driver_provider.dart';
import 'package:swiftroute_app/features/driver/data/models/driver_model.dart';
import 'package:swiftroute_app/presentation/providers/auth_provider.dart';

class DriverProfileTab extends ConsumerWidget {
  const DriverProfileTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final driverState = ref.watch(driverProvider);
    final user = ref.watch(currentUserProvider);
    final driver = driverState.valueOrNull;
    final name = driver?.fullName.trim();
    final displayName = name?.isNotEmpty == true
        ? name!
        : user?.name.trim().isNotEmpty == true
        ? user!.name.trim()
        : 'Tài xế';
    final email = user?.email.trim();

    return Scaffold(
      appBar: AppBar(title: const Text('Tài khoản')),
      body: RefreshIndicator(
        onRefresh: ref.read(driverProvider.notifier).refreshProfile,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          children: [
            if (driverState.isLoading) const LinearProgressIndicator(),
            if (driverState.hasError)
              const ListTile(
                leading: Icon(Icons.error_outline, color: AppColors.error),
                title: Text('Không tải được hồ sơ tài xế'),
                subtitle: Text('Kéo xuống để tải lại hồ sơ.'),
              ),
            Card(
              child: ListTile(
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 9,
                ),
                leading: const Icon(
                  Icons.person_outline_rounded,
                  color: AppColors.primary,
                ),
                title: Text(
                  displayName,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                subtitle: email?.isNotEmpty == true ? Text(email!) : null,
              ),
            ),
            if (driver != null) ...[
              if (driver.status != 'ACTIVE') ...[
                const SizedBox(height: 16),
                _OnboardingPanel(driver: driver),
              ],
              const SizedBox(height: 20),
              Text(
                'Phương tiện và liên hệ',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Card(
                child: Column(
                  children: [
                    _DetailRow(
                      label: 'Biển số xe',
                      value: driver.licensePlate.isEmpty
                          ? 'Chưa bổ sung'
                          : driver.licensePlate,
                      icon: Icons.pin_outlined,
                    ),
                    const Divider(height: 1, indent: 52),
                    _DetailRow(
                      label: 'Loại phương tiện',
                      value: driver.vehicleTypeLabel,
                      icon: Icons.two_wheeler_outlined,
                    ),
                    const Divider(height: 1, indent: 52),
                    _DetailRow(
                      label: 'Số điện thoại',
                      value: driver.phone.isEmpty
                          ? 'Chưa bổ sung'
                          : driver.phone,
                      icon: Icons.phone_outlined,
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 20),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => _confirmLogout(context, ref),
                icon: const Icon(Icons.logout_rounded),
                label: const Text('Đăng xuất'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _confirmLogout(BuildContext context, WidgetRef ref) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Xác nhận đăng xuất'),
        content: const Text(
          'Bạn có chắc chắn muốn kết thúc ca làm và đăng xuất khỏi ứng dụng không?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text(
              'Ở lại',
              style: TextStyle(color: AppColors.textSecondary),
            ),
          ),
          FilledButton(
            onPressed: () async {
              Navigator.of(ctx).pop();
              await ref.read(authProvider.notifier).logout();
              if (context.mounted && Navigator.of(context).canPop()) {
                Navigator.of(context).popUntil((route) => route.isFirst);
              }
            },
            child: const Text('Đăng xuất'),
          ),
        ],
      ),
    );
  }
}

class _OnboardingPanel extends ConsumerStatefulWidget {
  const _OnboardingPanel({required this.driver});
  final DriverModel driver;

  @override
  ConsumerState<_OnboardingPanel> createState() => _OnboardingPanelState();
}

class _OnboardingPanelState extends ConsumerState<_OnboardingPanel> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _phone;
  late final TextEditingController _plate;
  late final TextEditingController _capacity;
  late String _vehicleType;
  var _saving = false;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(text: widget.driver.fullName);
    _phone = TextEditingController(text: widget.driver.phone);
    _plate = TextEditingController(text: widget.driver.licensePlate);
    _capacity = TextEditingController(
      text: widget.driver.capacity?.toString() ?? '',
    );
    _vehicleType =
        const {'MOTORCYCLE', 'CAR', 'VAN'}.contains(widget.driver.vehicleType)
        ? widget.driver.vehicleType
        : 'MOTORCYCLE';
  }

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _plate.dispose();
    _capacity.dispose();
    super.dispose();
  }

  Future<void> _saveAndSubmit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _saving = true);
    final notifier = ref.read(driverProvider.notifier);
    final saved = await notifier.saveProfile(
      fullName: _name.text.trim(),
      phone: _phone.text.trim(),
      licensePlate: _plate.text.trim().toUpperCase(),
      vehicleType: _vehicleType,
      capacity: int.parse(_capacity.text),
    );
    final submitted = saved && await notifier.submitProfile();
    if (mounted) {
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            submitted
                ? 'Đã gửi hồ sơ cho doanh nghiệp xét duyệt.'
                : 'Chưa thể gửi hồ sơ. Kiểm tra thông tin và thử lại.',
          ),
          backgroundColor: submitted ? AppColors.success : AppColors.error,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final status = widget.driver.status;
    if (status == 'PENDING_APPROVAL') {
      return _statusBox(
        'Đang chờ doanh nghiệp duyệt',
        'Bạn sẽ nhận được trạng thái mới sau khi quản trị xử lý hồ sơ.',
        AppColors.primary,
      );
    }
    if (status == 'SUSPENDED') {
      return _statusBox(
        'Tài khoản đang tạm ngưng',
        'Liên hệ quản trị doanh nghiệp để được hỗ trợ.',
        AppColors.error,
      );
    }
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.divider),
      ),
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Hoàn thiện hồ sơ',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 6),
            const Text(
              'Điền đủ thông tin rồi gửi doanh nghiệp xét duyệt trước khi nhận đơn.',
              style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
            ),
            if (widget.driver.reviewNote?.isNotEmpty == true) ...[
              const SizedBox(height: 12),
              Text(
                'Cần bổ sung: ${widget.driver.reviewNote}',
                style: const TextStyle(
                  fontSize: 13,
                  color: AppColors.error,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 16),
            TextFormField(
              controller: _name,
              decoration: const InputDecoration(labelText: 'Họ và tên'),
              validator: (value) => value == null || value.trim().length < 2
                  ? 'Nhập họ và tên'
                  : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'Số điện thoại'),
              validator: (value) =>
                  RegExp(r'^\+?[0-9]{9,15}$').hasMatch(value?.trim() ?? '')
                  ? null
                  : 'Số điện thoại gồm 9–15 chữ số',
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _vehicleType,
              decoration: const InputDecoration(labelText: 'Loại phương tiện'),
              items: const [
                DropdownMenuItem(value: 'MOTORCYCLE', child: Text('Xe máy')),
                DropdownMenuItem(value: 'CAR', child: Text('Ô tô')),
                DropdownMenuItem(value: 'VAN', child: Text('Xe van')),
              ],
              onChanged: (value) =>
                  setState(() => _vehicleType = value ?? 'MOTORCYCLE'),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _plate,
              textCapitalization: TextCapitalization.characters,
              decoration: const InputDecoration(labelText: 'Biển số xe'),
              validator: (value) => value == null || value.trim().isEmpty
                  ? 'Bổ sung biển số trước khi gửi duyệt'
                  : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _capacity,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Sức chứa (đơn)'),
              validator: (value) => (int.tryParse(value ?? '') ?? 0) > 0
                  ? null
                  : 'Sức chứa phải lớn hơn 0',
            ),
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: _saving ? null : _saveAndSubmit,
                child: Text(_saving ? 'Đang gửi…' : 'Lưu và gửi duyệt'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _statusBox(String title, String detail, Color color) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.08),
      borderRadius: BorderRadius.circular(8),
      border: Border.all(color: color.withValues(alpha: 0.25)),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: TextStyle(fontWeight: FontWeight.bold, color: color),
        ),
        const SizedBox(height: 4),
        Text(
          detail,
          style: const TextStyle(fontSize: 13, color: AppColors.textSecondary),
        ),
      ],
    ),
  );
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({
    required this.label,
    required this.value,
    required this.icon,
  });
  final String label;
  final String value;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: Icon(icon, size: 20, color: AppColors.textSecondary),
      title: Text(label, style: Theme.of(context).textTheme.bodySmall),
      subtitle: Text(value, style: Theme.of(context).textTheme.bodyLarge),
    );
  }
}
