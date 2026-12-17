import api from '@/lib/api';

export interface TrackingConfig {
  disclose_eta: boolean;
  email_trigger: 'NONE' | 'ON_DISPATCH' | 'ON_DELIVERY_STARTED' | 'BEFORE_ARRIVAL';
  email_sender_name: string;
  email_subject: string;
  email_body: string;
}

export interface TrackingEmailPreview {
  subject: string;
  body: string;
}

const path = '/tenants/me/tracking-config';

export const trackingConfigRepository = {
  async get(tenantId: string, signal: AbortSignal) {
    const { data } = await api.get<TrackingConfig>(path, { headers: { 'X-Tenant-Id': tenantId }, signal });
    return data;
  },
  async save(tenantId: string, config: TrackingConfig) {
    const { data } = await api.put<TrackingConfig>(path, config, { headers: { 'X-Tenant-Id': tenantId } });
    return data;
  },
  async preview(tenantId: string, config: TrackingConfig) {
    const { data } = await api.post<TrackingEmailPreview>(path + '/preview', config,
      { headers: { 'X-Tenant-Id': tenantId } });
    return data;
  },
};
