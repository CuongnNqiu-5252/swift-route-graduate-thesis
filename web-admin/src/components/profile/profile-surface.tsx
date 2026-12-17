import Image from 'next/image';
import type { ReactNode } from 'react';
import { useLocale } from '@/i18n/provider';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { ProfileAvatar } from './profile-avatar';

export function ProfileSurface({ name, email, actions, children }: {
  name?: string;
  email?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLocale();

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <h1 className="text-2xl font-semibold text-slate-950 sm:text-3xl">{t('Hồ sơ cá nhân')}</h1>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <Image src="/images/profile-cover.png" alt="" width={2564} height={200} unoptimized
          className="block h-16 w-full object-fill sm:h-22 lg:h-25" />
        <div className="px-4 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-3 py-5 sm:items-center sm:py-6">
            <ProfileAvatar name={name} email={email} />
            {actions}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function ProfileEmail({ email, verified }: { email?: string; verified?: boolean }) {
  const { t } = useLocale();

  return (
    <section aria-labelledby="profile-email-heading" className="border-t border-slate-200 py-5 sm:py-6">
      <h2 id="profile-email-heading" className="text-base font-semibold text-slate-950">{t('Email đăng nhập')}</h2>
      <div className="mt-3 flex items-start gap-3">
        <span aria-hidden="true" className="relative grid size-12 shrink-0 place-items-center">
          <Image src="/images/profile-email-disc.svg" alt="" width={48} height={48} unoptimized className="absolute inset-0" />
          <Image src="/images/profile-email.svg" alt="" width={24} height={24} unoptimized className="relative" />
        </span>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="min-w-0 text-sm font-medium wrap-break-word text-slate-900">{email || '—'}</p>
            <StatusIndicator tone={verified ? 'success' : 'neutral'}>
              {t(verified ? 'Email đã xác minh' : 'Email chưa xác minh')}
            </StatusIndicator>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">{t('Email đăng nhập không thể thay đổi tại đây.')}</p>
        </div>
      </div>
    </section>
  );
}
