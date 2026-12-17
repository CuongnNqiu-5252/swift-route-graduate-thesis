'use client';

import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import { useLocale } from '@/i18n/provider';

export default function Loading() {
  const { t } = useLocale();
  return <LoadingSkeleton label={t('Đang tải…')} variant="form" className="max-w-5xl" />;
}
