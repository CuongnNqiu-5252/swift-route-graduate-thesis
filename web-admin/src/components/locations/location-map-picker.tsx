'use client';

import dynamic from 'next/dynamic';
import { useLocale } from '@/i18n/provider';
import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import type { LocationMapPickerProps } from './location-map-picker-inner';

const Inner = dynamic(() => import('./location-map-picker-inner'), {
  ssr: false,
  loading: function MapLoading() {
    const { t } = useLocale();
    return <LoadingSkeleton label={t('Đang tải bản đồ…')} variant="map" className="h-72" />;
  },
});

export default function LocationMapPicker(props: LocationMapPickerProps) {
  return <Inner {...props} />;
}
