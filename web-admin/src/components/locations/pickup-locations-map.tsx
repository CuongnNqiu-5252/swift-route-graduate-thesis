'use client';

import dynamic from 'next/dynamic';
import { useLocale } from '@/i18n/provider';
import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import type { PickupLocationsMapProps } from './pickup-locations-map-inner';

const Inner = dynamic(() => import('./pickup-locations-map-inner'), {
  ssr: false,
  loading: function MapLoading() {
    const { t } = useLocale();
    return <LoadingSkeleton label={t('Đang tải bản đồ kho…')} variant="map" className="h-80" />;
  },
});

export default function PickupLocationsMap(props: PickupLocationsMapProps) {
  return <Inner {...props} />;
}
