'use client';

import { useAuth } from '@/application/contexts/auth-context';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useLocale } from '@/i18n/provider';
import { cn } from '@/lib/utils';
import { ChevronDown, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

interface SettingsLink {
  href: string;
  label: string;
  permissions?: string[];
  availableWithoutWorkspace?: boolean;
}

const settingsGroups: { label: string; items: SettingsLink[] }[] = [
  {
    label: 'Quản trị',
    items: [
      { href: '/settings', label: 'Cài đặt chung', permissions: ['tenant:settings:read'] },
      { href: '/organizations', label: 'Tổ chức', availableWithoutWorkspace: true },
      { href: '/members', label: 'Nhân sự', permissions: ['member:read'] },
      { href: '/onboarding', label: 'Thiết lập doanh nghiệp', permissions: ['tenant:settings:manage'] },
      { href: '/proof-of-delivery', label: 'Bằng chứng giao nhận' },
    ],
  },
  {
    label: 'Nguồn lực giao hàng',
    items: [
      { href: '/drivers', label: 'Tài xế', permissions: ['driver:read', 'vehicle:read'] },
      { href: '/locations', label: 'Điểm lấy hàng', permissions: ['hub:read'] },
    ],
  },
];

function matchesSettingsLink(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + '/');
}

export function isSettingsPath(pathname: string) {
  return settingsGroups.some(({ items }) => items.some(({ href }) => matchesSettingsLink(pathname, href)));
}

export function useSettingsGroups() {
  const { user, hasPermission } = useAuth();
  if (!user) return [];

  return settingsGroups
    .map(({ label, items }) => ({
      label,
      items: items.filter(({ availableWithoutWorkspace, permissions }) =>
        (user.tenantId || availableWithoutWorkspace) && (!permissions || hasPermission(permissions))),
    }))
    .filter(({ items }) => items.length > 0);
}

export function SettingsNavigation() {
  const pathname = usePathname();
  const { t } = useLocale();
  const groups = useSettingsGroups();
  const selected = groups.flatMap(({ items }) => items).find(({ href }) => matchesSettingsLink(pathname, href));

  if (groups.length === 0) return null;

  return (
    <>
      <nav aria-label={t('Cài đặt')} className="hidden space-y-6 xl:sticky xl:top-0 xl:block xl:self-start">
        {groups.map(({ label, items }) => (
          <div key={label}>
            <p className="mb-1.5 px-2.5 text-xs font-semibold text-slate-600">{t(label)}</p>
            <ul aria-label={t(label)} className="space-y-0.5">
              {items.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={selected?.href === href ? 'page' : undefined}
                    className={cn(
                      'flex min-h-10 items-center rounded-sm px-2.5 py-2 text-sm leading-snug focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600',
                      selected?.href === href
                        ? 'bg-blue-50 font-semibold text-blue-800'
                        : 'font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-950',
                    )}
                  >
                    {t(label)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="xl:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={selected ? [t('Cài đặt'), t(selected.label)].join(' · ') : t('Cài đặt')}
              className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-sm border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:w-auto"
            >
              <Settings size={16} className="shrink-0 text-slate-500" aria-hidden="true" />
              <span>{t(selected?.label ?? 'Cài đặt')}</span>
              <ChevronDown size={16} className="ml-auto shrink-0 text-slate-500 sm:ml-2" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent collisionPadding={12} className="max-h-[var(--radix-dropdown-menu-content-available-height)]">
            {groups.map(({ label, items }, index) => (
              <div role="group" aria-label={t(label)} key={label}>
                {index > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel>{t(label)}</DropdownMenuLabel>
                {items.map(({ href, label }) => (
                  <DropdownMenuItem asChild key={href} className="min-h-11">
                    <Link href={href} aria-current={selected?.href === href ? 'page' : undefined}>
                      {t(label)}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
