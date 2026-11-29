'use client';

import { languageOptions, useLanguagePreference } from '@/components/layout/language-select';
import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { NotificationBell } from '@/components/layout/notification-bell';
import { WorkspaceAssistant } from '@/components/layout/workspace-assistant';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CustomSelect } from '@/components/ui/select';
import { tenantSettingsRepository } from '@/infrastructure/repositories/tenant-settings.repository';
import { Membership, switchTenant, tenantWorkflow } from '@/infrastructure/repositories/tenant-workflow.repository';
import { Globe, LogOut, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export function Navbar() {
  const { locale, t } = useLocale();
  const { user, logout, hasPermission } = useAuth();
  const { pending: languagePending, changeLanguage } = useLanguagePreference();
  const canUseAssistant = ['OWNER', 'TENANT_ADMIN', 'OPERATOR'].includes(user?.tenantRole ?? user?.role ?? '')
    && hasPermission(['order:read', 'dispatch:read', 'dispatch:execute']);
  const [workspaces, setWorkspaces] = useState<Array<Membership & { businessName?: string }>>([]);
  const displayName = user?.name?.trim() || user?.email || t('Quản trị viên');
  const avatarInitial = Array.from(displayName)[0].toLocaleUpperCase(locale);
  const accountMenuLabel = t('Menu tài khoản');

  useEffect(() => {
    tenantWorkflow
      .memberships()
      .then((items) =>
        Promise.all(
          items.map(async (item) => {
            try {
              const businessName = await tenantSettingsRepository.getBusinessName(item.tenant_id);
              return { ...item, businessName };
            } catch {
              return item;
            }
          })
        )
      )
      .then(setWorkspaces)
      .catch(() => setWorkspaces([]));
  }, []);

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2 bg-[#eef1f4] px-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <span className="hidden text-xs font-medium text-slate-500 sm:inline">{t("Doanh nghiệp")}</span>
        {workspaces.length > 0 ? (
          <CustomSelect
            aria-label={t("Đổi doanh nghiệp")}
            value={user?.tenantId || ''}
            placeholder={t("Chọn doanh nghiệp")}
            onValueChange={(nextTenantId) => void switchTenant(nextTenantId)}
            className="min-w-0 max-w-56"
            options={workspaces.map((item) => ({
              value: item.tenant_id,
              label: item.businessName || `${t("Doanh nghiệp")} ${item.tenant_id.slice(0, 8)}`,
            }))}
          />
        ) : (
          <Link href="/organizations" className="text-sm font-medium text-blue-700 underline underline-offset-4">
            {t("Tạo doanh nghiệp")}
          </Link>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
        <NotificationBell />
        {user?.tenantId && canUseAssistant && <WorkspaceAssistant key={user.tenantId} tenantId={user.tenantId} />}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={accountMenuLabel}
              title={accountMenuLabel}
              className="grid size-11 cursor-pointer place-items-center rounded-full transition-colors hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600 data-[state=open]:bg-white"
            >
              <span className="grid size-9 place-items-center rounded-full bg-blue-100 text-sm font-semibold text-blue-800" aria-hidden="true">
                {avatarInitial}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} collisionPadding={8} className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64">
            <div className="flex items-center gap-3 px-2.5 py-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blue-100 text-base font-semibold text-blue-800" aria-hidden="true">
                {avatarInitial}
              </span>
              <div className="min-w-0">
                <p className="wrap-anywhere text-sm font-semibold text-slate-950">{displayName}</p>
                {user?.email && user.email !== displayName && (
                  <p className="wrap-anywhere text-xs text-slate-600">{user.email}</p>
                )}
              </div>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="min-h-11">
              <Link href="/profile">
                <UserRound size={16} className="text-slate-500" aria-hidden="true" />
                {t('Hồ sơ cá nhân')}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup aria-label={t('Ngôn ngữ')} value={locale} onValueChange={changeLanguage}>
              <div className="flex items-center gap-2.5 px-2.5 pb-1 pt-2 text-xs font-medium text-slate-600" aria-hidden="true">
                <Globe size={16} />
                {t('Ngôn ngữ')}
              </div>
              {languageOptions.map(({ value, label, lang }) => (
                <DropdownMenuRadioItem key={value} value={value} disabled={languagePending} lang={lang} className="min-h-11 ps-9">
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={logout} className="min-h-11">
              <LogOut size={16} className="text-slate-500" aria-hidden="true" />
              {t('Đăng xuất')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
