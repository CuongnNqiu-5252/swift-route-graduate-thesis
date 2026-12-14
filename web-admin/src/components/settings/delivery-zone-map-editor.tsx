'use client';

import { useLocale } from '@/i18n/provider';
import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import dynamic from 'next/dynamic';
import type { DeliveryZoneMapEditorProps, MapInteractionMode } from './delivery-zone-map-editor-inner';

export type { DeliveryZoneMapEditorProps, MapInteractionMode };

const DeliveryZoneMapEditorInner = dynamic(() => import('./delivery-zone-map-editor-inner'), {
  ssr: false,
  loading: function MapLoading() {
    const { t } = useLocale();
    return <LoadingSkeleton label={t('Đang tải bản đồ phạm vi giao hàng…')} variant="map" className="h-[430px]" />;
  },
});

export default function DeliveryZoneMapEditor(props: DeliveryZoneMapEditorProps) {
  return <DeliveryZoneMapEditorInner {...props} />;
}
