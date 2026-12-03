'use client';

import { Languages } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { CustomSelect } from '@/components/ui/select';
import { localeCookie, resolveLocale } from '@/i18n/locale';
import { useLocale } from '@/i18n/provider';

export const languageOptions = [
  { value: 'vi', label: 'Tiếng Việt', lang: 'vi' },
  { value: 'en', label: 'English', lang: 'en' },
] as const;

export function useLanguagePreference() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function changeLanguage(value: string) {
    const locale = resolveLocale(value);
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${localeCookie}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    startTransition(() => router.refresh());
  }

  return { pending, changeLanguage };
}

export function LanguageSelect() {
  const { locale, t } = useLocale();
  const { pending, changeLanguage } = useLanguagePreference();

  return (
    <CustomSelect
      aria-label={t('Ngôn ngữ')}
      value={locale}
      disabled={pending}
      leadingIcon={<Languages size={15} aria-hidden="true" />}
      className="w-auto min-w-[8.25rem] border-slate-300 text-slate-800"
      options={[...languageOptions]}
      onValueChange={changeLanguage}
    />
  );
}
