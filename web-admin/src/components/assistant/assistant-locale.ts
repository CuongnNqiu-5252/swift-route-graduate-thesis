// Tiny bilingual helper for assistant-only strings, so the shared message catalog stays untouched.
export type AssistantLocale = 'vi' | 'en';

export function tr(locale: string, vi: string, en: string): string {
  return locale === 'en' ? en : vi;
}
