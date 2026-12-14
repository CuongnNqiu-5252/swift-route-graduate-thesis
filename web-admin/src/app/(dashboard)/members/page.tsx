'use client';

import { LoadingSkeleton } from '@/components/ui/loading-skeleton';

import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { AccessDeniedNotice, PermissionGuard } from '@/components/auth/permission-guard';
import { MemberPermissionsModal } from '@/components/members/member-permissions-modal';
import { extractApiErrorMessage } from '@/components/members/permission-utils';
import { RoleTemplatesPanel } from '@/components/members/role-templates-panel';
import { AccountAvatar } from '@/components/profile/account-avatar';
import { Button } from '@/components/ui/button';
import { SlidingTabIndicator } from '@/components/ui/sliding-tab-indicator';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import { StatusIndicator, type StatusTone } from '@/components/ui/status-indicator';
import {
  MEMBER_ROLE_LABEL,
  MEMBER_STATUS_LABEL,
  PermissionCatalog,
  TenantInvitation,
  TenantMember,
  TenantMembershipRole,
} from '@/domain/entities/member.entity';
import {
  getCurrentTenantId,
  memberRepository,
} from '@/infrastructure/repositories/member.repository';
import {
  Clock,
  Copy,
  Lock,
  Mail,
  MoreHorizontal,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

export default function MembersPage() {
  const { t, intlLocale } = useLocale();
  const { user, hasPermission } = useAuth();
  const [activeTab, setActiveTab] = useState<'members' | 'invitations' | 'role-templates'>('members');
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [invitations, setInvitations] = useState<TenantInvitation[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalog | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusTarget, setStatusTarget] = useState<TenantMember | null>(null);

  // Invite modal state
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TenantMembershipRole>('OPERATOR');

  // Granular permissions modal state
  const [editingMember, setEditingMember] = useState<TenantMember | null>(null);

  // Success invite link modal
  const [createdInviteLink, setCreatedInviteLink] = useState<{ email: string; token: string } | null>(null);

  const tenantId = user?.tenantId || getCurrentTenantId();
  const canReadMembers = hasPermission('member:read');
  const canInviteMembers = hasPermission('member:invite');
  const canManageMembers = hasPermission('member:manage');
  const actorIsOwner = (user?.tenantRole ?? user?.role ?? '').toUpperCase() === 'OWNER';

  const fetchData = useCallback(async () => {
    if (!canReadMembers || !tenantId) {
      setIsLoading(false);
      return;
    }
    try {
      const [membersData, invitationsData, catalogData] = await Promise.all([
        memberRepository.getMembers(tenantId),
        memberRepository.getInvitations(tenantId),
        memberRepository.getPermissionsCatalog(tenantId).catch(() => null),
      ]);
      setMembers(membersData);
      setInvitations(invitationsData);
      if (catalogData) {
        setCatalog(catalogData);
      }
    } catch (err: unknown) {
      toast.error(extractApiErrorMessage(err, t('Không thể tải dữ liệu nhân sự.')));
    } finally {
      setIsLoading(false);
    }
  }, [canReadMembers, tenantId, t]);

  useEffect(() => {
    if (!canReadMembers || !tenantId) {
      return;
    }
    let active = true;
    Promise.all([
      memberRepository.getMembers(tenantId),
      memberRepository.getInvitations(tenantId),
      memberRepository.getPermissionsCatalog(tenantId).catch(() => null),
    ])
      .then(([membersData, invitationsData, catalogData]) => {
        if (!active) return;
        setMembers(membersData);
        setInvitations(invitationsData);
        if (catalogData) {
          setCatalog(catalogData);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          toast.error(extractApiErrorMessage(err, t('Không thể tải dữ liệu nhân sự.')));
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [canReadMembers, tenantId, t]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLivePermissionsUpdate = () => {
      void fetchData();
    };
    window.addEventListener('swiftroute:permissions-updated', handleLivePermissionsUpdate);
    return () => {
      window.removeEventListener('swiftroute:permissions-updated', handleLivePermissionsUpdate);
    };
  }, [fetchData]);

  if (!canReadMembers) {
    return <AccessDeniedNotice requiredPermission="member:read" />;
  }

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) {
      toast.error(t('Vui lòng nhập email'));
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await memberRepository.inviteMember(
        { email: inviteEmail.trim(), role: inviteRole },
        tenantId
      );
      toast.success(t('Đã gửi lời mời thành công!'));
      setIsInviteModalOpen(false);
      setInviteEmail('');
      setCreatedInviteLink({
        email: res.email,
        token: res.invite_token,
      });
      void fetchData();
    } catch (err: unknown) {
      toast.error(extractApiErrorMessage(err, t('Không thể tạo lời mời.')));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (member: TenantMember) => {
    const isSuspending = member.status === 'ACTIVE';
    const actionText = isSuspending ? t('khóa') : t('mở khóa');

    try {
      const targetStatus = isSuspending ? 'SUSPENDED' : 'ACTIVE';
      await memberRepository.updateMemberStatus(member.membership_id, targetStatus, tenantId);
      toast.success(`Đã ${actionText} tài khoản thành công!`);
      void fetchData();
      return true;
    } catch (err: unknown) {
      toast.error(extractApiErrorMessage(err, `Không thể ${actionText} tài khoản.`));
      return false;
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success(t('Đã sao chép vào bộ nhớ tạm!'));
  };

  const canModifyTargetMember = (member: TenantMember) => {
    if (!canManageMembers) return false;
    if (member.role === 'OWNER') return false;
    if (member.user_id === user?.id) return false;
    if (!actorIsOwner && member.role === 'TENANT_ADMIN') return false;
    return true;
  };

  return (
    <div className="space-y-6 sm:p-2 lg:p-6">
      {statusTarget && (
        <ConfirmationDialog
          title={statusTarget.status === 'ACTIVE' ? t('Khoá tài khoản') : t('Mở khoá tài khoản')}
          description={`${statusTarget.status === 'ACTIVE' ? t('Xác nhận khoá tài khoản:') : t('Xác nhận mở khoá tài khoản:')} ${statusTarget.full_name || statusTarget.email}`}
          confirmLabel={statusTarget.status === 'ACTIVE' ? t('Khoá tài khoản') : t('Mở khoá tài khoản')}
          destructive={statusTarget.status === 'ACTIVE'}
          onCancel={() => setStatusTarget(null)}
          onConfirm={() => handleToggleStatus(statusTarget)}
        />
      )}
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-7 w-7 text-blue-600" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">{t('Quản lý Nhân sự')}</h1>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => void fetchData()} className="gap-2">
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            {t('Làm mới')}
          </Button>
          <PermissionGuard permission="member:invite">
            <Button onClick={() => setIsInviteModalOpen(true)} className="gap-2 bg-blue-600 hover:bg-blue-700">
              <UserPlus className="h-4 w-4" />
              {t('Mời thêm')}
            </Button>
          </PermissionGuard>
        </div>
      </div>

      {/* Tabs */}
      <div className="relative isolate flex flex-wrap gap-4 border-b border-gray-200">
        <SlidingTabIndicator underline className="bg-blue-600" />
        <button
          type="button"
          aria-pressed={activeTab === 'members'}
          onClick={() => setActiveTab('members')}
          className="flex items-center gap-2 border-b-2 border-transparent pb-3 text-sm font-semibold text-gray-500 transition-colors hover:text-gray-700 aria-pressed:text-blue-600"
        >
          <Users className="h-4 w-4" />
          {t('Thành viên')} · {members.length}
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'invitations'}
          onClick={() => setActiveTab('invitations')}
          className="flex items-center gap-2 border-b-2 border-transparent pb-3 text-sm font-semibold text-gray-500 transition-colors hover:text-gray-700 aria-pressed:text-blue-600"
        >
          <Mail className="h-4 w-4" />
          {t('Lời mời đang chờ')} · {invitations.filter((i) => i.status === 'PENDING').length}
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'role-templates'}
          onClick={() => setActiveTab('role-templates')}
          className="flex items-center gap-2 border-b-2 border-transparent pb-3 text-sm font-semibold text-gray-500 transition-colors hover:text-gray-700 aria-pressed:text-blue-600"
        >
          <ShieldCheck className="h-4 w-4" />
          {t('Mẫu quyền vai trò')}
        </button>
      </div>

      {/* Tab Content: Members */}
      {activeTab === 'members' && (
        <Card className="overflow-hidden border-slate-200 shadow-none">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-slate-600" aria-label={t('Thành viên')}>
                <thead className="border-b border-slate-200 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t('Nhân sự')}</th>
                    <th className="hidden px-4 py-3 font-medium whitespace-nowrap lg:table-cell">{t('Vai trò')}</th>
                    <th className="hidden px-4 py-3 font-medium whitespace-nowrap lg:table-cell">{t('Trạng thái')}</th>
                    <th className="hidden px-4 py-3 font-medium whitespace-nowrap lg:table-cell">{t('Ngày gia nhập')}</th>
                    <th className="w-0 px-3 py-3 text-right font-medium"><span className="sr-only lg:not-sr-only lg:whitespace-nowrap">{t('Thao tác')}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {isLoading && members.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <LoadingSkeleton label={t('Đang tải danh sách nhân sự...')} />
                      </td>
                    </tr>
                  ) : members.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-600">
                        {t('Chưa có nhân viên nào trong doanh nghiệp.')}
                      </td>
                    </tr>
                  ) : (
                    members.map((member) => {
                      const canManageThis = canModifyTargetMember(member);
                      const isActive = member.status === 'ACTIVE';
                      const displayName = member.full_name || t('Chưa đặt tên');
                      const role = t(MEMBER_ROLE_LABEL[member.role] || member.role);
                      const joined = member.created_at ? new Date(member.created_at).toLocaleDateString(intlLocale) : '—';
                      const customized = member.granted_permissions.length > 0 || member.revoked_permissions.length > 0;
                      const isDriverLogin = member.role === 'DRIVER' && /^driver\+.+@driver\.swiftroute\.internal$/i.test(member.email);
                      const statusTone: StatusTone =
                        member.status === 'ACTIVE'
                          ? 'success'
                          : member.status === 'PENDING'
                            ? 'warning'
                            : member.status === 'SUSPENDED'
                              ? 'danger'
                              : 'neutral';
                      const status = <StatusIndicator tone={statusTone}>{t(MEMBER_STATUS_LABEL[member.status] || member.status)}</StatusIndicator>;
                      const roleLabel = <><span>{role}</span>{customized && <span className="block text-xs text-slate-600">{t('Quyền tùy chỉnh')}</span>}</>;
                      return (
                        <tr key={member.membership_id} className="transition-colors hover:bg-slate-50/80">
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-3 lg:items-center">
                              <AccountAvatar key={member.avatar_version} name={member.full_name}
                                path={member.avatar_version ? `/tenants/${member.tenant_id}/members/${member.membership_id}/avatar` : undefined} />
                              <div className="min-w-0">
                                <div className="font-semibold break-words text-slate-900">{displayName}</div>
                                {member.email && !isDriverLogin && <div className="mt-0.5 break-all text-xs text-slate-600">{member.email}</div>}
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs lg:hidden">
                                  <span>{roleLabel}</span>{status}
                                  {member.created_at && <time dateTime={member.created_at} className="text-slate-600">{joined}</time>}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="hidden px-4 py-3 text-slate-700 lg:table-cell">{roleLabel}</td>
                          <td className="hidden px-4 py-3 lg:table-cell">{status}</td>
                          <td className="hidden px-4 py-3 text-xs whitespace-nowrap tabular-nums text-slate-600 lg:table-cell">{joined}</td>

                          <td className="px-3 py-3 text-right align-top lg:align-middle">
                            {canManageThis && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button type="button" variant="ghost" size="sm" className="size-11 px-0 lg:size-9"
                                    aria-label={`${t('Thao tác')} · ${displayName}`}>
                                    <MoreHorizontal className="size-5" aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-48">
                                  <DropdownMenuItem className="min-h-11" onSelect={() => setEditingMember(member)}>
                                    <SlidersHorizontal className="size-4" aria-hidden="true" />{t('Chỉnh quyền')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem className="min-h-11" onSelect={() => setStatusTarget(member)}>
                                    {isActive ? <Lock className="size-4" aria-hidden="true" /> : <Unlock className="size-4" aria-hidden="true" />}
                                    {t(isActive ? 'Khóa' : 'Mở khóa')}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab Content: Invitations */}
      {activeTab === 'invitations' && (
        <Card className="overflow-hidden border-slate-200 shadow-none">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t('Email được mời')}</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">{t('Vai trò dự kiến')}</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">{t('Trạng thái')}</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">{t('Hạn lời mời')}</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">{t('Thời gian tạo')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {isLoading && invitations.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <LoadingSkeleton label={t('Đang tải danh sách lời mời...')} />
                      </td>
                    </tr>
                  ) : invitations.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400">
                        {t('Không có lời mời nào.')}
                      </td>
                    </tr>
                  ) : (
                    invitations.map((inv) => {
                      const invTone: StatusTone =
                        inv.status === 'PENDING'
                          ? 'warning'
                          : inv.status === 'ACCEPTED'
                            ? 'success'
                            : 'neutral';
                      return (
                        <tr key={inv.id} className="transition-colors hover:bg-slate-50/80">
                          <td className="px-4 py-3 font-medium text-slate-900">{inv.email}</td>

                          <td className="px-4 py-3 whitespace-nowrap text-sm text-slate-700">
                            {t(MEMBER_ROLE_LABEL[inv.role] || inv.role)}
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusIndicator tone={invTone}>
                              {inv.status === 'PENDING'
                                ? t('Chờ chấp nhận')
                                : inv.status === 'ACCEPTED'
                                  ? t('Đã chấp nhận')
                                  : inv.status === 'EXPIRED'
                                    ? t('Đã hết hạn')
                                    : t('Đã thu hồi')}
                            </StatusIndicator>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap text-xs tabular-nums text-slate-500">
                            <div className="flex items-center gap-1">
                              <Clock className="h-3 w-3 text-slate-400" />
                              {new Date(inv.expires_at).toLocaleString(intlLocale)}
                            </div>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap text-xs tabular-nums text-slate-500">
                            {new Date(inv.created_at).toLocaleString(intlLocale)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab Content: Role Templates */}
      {activeTab === 'role-templates' && (
        <RoleTemplatesPanel
          catalog={catalog}
          tenantId={tenantId}
          onUpdated={fetchData}
        />
      )}

      {/* Invite Modal */}
      {isInviteModalOpen && canInviteMembers && (
        <Modal
          open
          onOpenChange={setIsInviteModalOpen}
          title={t('Mời nhân viên vào doanh nghiệp')}
          className="max-w-md"
          dismissOnPointerDownOutside={false}
        >
          <form onSubmit={handleInviteSubmit} className="space-y-4">
            <Input
              type="email"
              label={t('Email nhân viên')}
              leadingIcon={<Mail size={16} />}
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="nhanvien@doanhnghiep.vn"
            />

            <div>
              <label className="block text-xs font-medium text-gray-700">{t('Vai trò trong doanh nghiệp *')}</label>
              <CustomSelect
                aria-label={t('Vai trò trong doanh nghiệp *')}
                value={inviteRole}
                onValueChange={(next) => setInviteRole(next as TenantMembershipRole)}
                className="mt-1"
                options={[
                  { value: 'OPERATOR', label: t('Nhân viên vận hành') },
                  ...(actorIsOwner
                    ? [{ value: 'TENANT_ADMIN', label: t('Quản trị viên chi nhánh') }]
                    : []),
                  { value: 'VIEWER', label: t('Người xem báo cáo') },
                ]}
              />
            </div>

            <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
              <Button type="button" variant="outline" onClick={() => setIsInviteModalOpen(false)}>
                {t('Hủy')}
              </Button>
              <Button type="submit" disabled={isSubmitting} className="bg-blue-600 hover:bg-blue-700">
                {isSubmitting ? t('Đang tạo...') : t('Tạo lời mời')}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Member Permissions Modal */}
      <MemberPermissionsModal
        key={editingMember ? `${editingMember.membership_id}-${editingMember.permissions_version}` : 'closed'}
        member={editingMember}
        catalog={catalog}
        tenantId={tenantId}
        onClose={() => setEditingMember(null)}
        onSaved={fetchData}
      />

      {/* Success Invite Token Display Modal */}
      {createdInviteLink && (
        <Modal
          open
          onOpenChange={(open) => { if (!open) setCreatedInviteLink(null); }}
          title={t('Tạo lời mời thành công!')}
          dismissOnPointerDownOutside={false}
        >
          <p className="text-sm text-gray-600">
            {t('Gửi đường dẫn bên dưới cho')} <strong>{createdInviteLink.email}</strong>:
          </p>

          <div className="mt-4 rounded-sm bg-gray-50 p-3 border border-gray-200">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              {t('Đường dẫn tham gia:')}
            </label>
            <div className="flex items-center justify-between gap-2">
              <code className="text-xs font-mono text-blue-700 break-all select-all">
                {typeof window !== 'undefined'
                  ? `${window.location.origin}/invitations?token=${createdInviteLink.token}`
                  : `/invitations?token=${createdInviteLink.token}`}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  copyToClipboard(
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/invitations?token=${createdInviteLink.token}`
                      : `/invitations?token=${createdInviteLink.token}`
                  )
                }
                className="flex-shrink-0 gap-1"
              >
                <Copy className="h-3.5 w-3.5" />
                {t('Sao chép liên kết')}
              </Button>
            </div>
          </div>

          <div className="mt-3 rounded-sm bg-gray-50 p-3 border border-gray-200">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              {t('Mã kích hoạt:')}
            </label>
            <div className="flex items-center justify-between gap-2">
              <code className="text-xs font-mono text-slate-700 break-all select-all">
                {createdInviteLink.token}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={() => copyToClipboard(createdInviteLink.token)}
                className="flex-shrink-0 gap-1"
              >
                <Copy className="h-3.5 w-3.5" />
                {t('Sao chép mã')}
              </Button>
            </div>
          </div>

          <div className="mt-6 flex justify-end">
            <Button onClick={() => setCreatedInviteLink(null)} className="bg-blue-600 hover:bg-blue-700">
              {t('Đã hoàn tất')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
