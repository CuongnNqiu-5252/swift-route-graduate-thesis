import type { OrderPriority } from '@/domain/entities/order.entity';
import type { OrderImportIssue } from '@/application/order-import-csv';
import api from '@/lib/api';

export interface ImportAddress {
  deliveryAddress: string;
  deliveryLat: number | null;
  deliveryLng: number | null;
}

export interface ImportRow extends ImportAddress {
  line: number;
  externalOrderCode: string;
  recipientName: string;
  recipientPhone: string;
  recipientEmail?: string;
  timeWindowStart: string | null;
  timeWindowEnd: string | null;
  weightKg: number | null;
  serviceDurationMinutes?: number | null;
  notes: string;
  priority?: OrderPriority;
}

export interface ImportResult {
  line: number;
  externalOrderCode: string;
  status: 'CREATED' | 'NEEDS_ADDRESS' | 'DUPLICATE' | 'INVALID' | 'CANCELLED';
  message?: string;
}

export interface PendingAddress {
  externalOrderCode: string;
  recipientName: string;
  deliveryAddress: string | null;
}

type ImportedRowPayload = {
  line: number;
  external_order_code: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_email?: string | null;
  delivery_address: string;
  delivery_lat: number | null;
  delivery_lng: number | null;
  time_window_start: string | null;
  time_window_end: string | null;
  weight_kg: number | null;
  service_duration_minutes?: number | null;
  notes: string;
  priority?: string | null;
};

type ImportResultPayload = Omit<ImportResult, 'externalOrderCode'> & { external_order_code: string };

function importResult({ external_order_code, ...row }: ImportResultPayload): ImportResult {
  return { ...row, externalOrderCode: external_order_code };
}

function addressPayload(address: ImportAddress) {
  return {
    delivery_address: address.deliveryAddress,
    delivery_lat: address.deliveryLat,
    delivery_lng: address.deliveryLng,
  };
}

export const orderImportRepository = {
  async previewExcel(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await api.post<{ rows: ImportedRowPayload[]; errors: ImportResultPayload[] }>('/orders/import/file/preview', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return {
      name: file.name,
      file,
      rows: data.rows.map((row): ImportRow => ({
        line: row.line,
        externalOrderCode: row.external_order_code,
        recipientName: row.recipient_name,
        recipientPhone: row.recipient_phone,
        recipientEmail: row.recipient_email ?? undefined,
        deliveryAddress: row.delivery_address,
        deliveryLat: row.delivery_lat,
        deliveryLng: row.delivery_lng,
        timeWindowStart: row.time_window_start,
        timeWindowEnd: row.time_window_end,
        weightKg: row.weight_kg,
        serviceDurationMinutes: row.service_duration_minutes,
        notes: row.notes,
        priority: ((row.priority || 'NORMAL').toString().toUpperCase() as OrderPriority),
      })),
      errors: data.errors.map(importResult),
    };
  },
  async exportExcelErrors(file: File, issues: OrderImportIssue[]) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('issues', new Blob([JSON.stringify(issues)], { type: 'application/json' }));
    const { data } = await api.post<Blob>('/orders/import/file/errors', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      responseType: 'blob',
    });
    return data;
  },
  async submit(rows: ImportRow[]) {
    const response = await api.post<ImportResultPayload[]>('/orders/import', rows.map((row) => ({
      ...addressPayload(row),
      line: row.line,
      external_order_code: row.externalOrderCode,
      recipient_name: row.recipientName,
      recipient_phone: row.recipientPhone,
      recipient_email: row.recipientEmail,
      time_window_start: row.timeWindowStart,
      time_window_end: row.timeWindowEnd,
      weight_kg: row.weightKg,
      service_duration_minutes: row.serviceDurationMinutes,
      notes: row.notes,
      priority: row.priority ?? 'NORMAL',
    })));
    return response.data.map(importResult);
  },
  async pending(after: string) {
    const response = await api.get<{
      external_order_code: string;
      recipient_name: string;
      delivery_address: string | null;
    }[]>('/orders/import/pending', { params: { after } });
    return response.data.map((row): PendingAddress => ({
      externalOrderCode: row.external_order_code,
      recipientName: row.recipient_name,
      deliveryAddress: row.delivery_address,
    }));
  },
  async complete(externalOrderCode: string, address: ImportAddress) {
    await api.post('/orders/import/pending/complete', {
      external_order_code: externalOrderCode,
      address: addressPayload(address),
    });
  },
  async cancel(externalOrderCode: string) {
    const response = await api.post<boolean>('/orders/import/pending/cancel', {
      external_order_code: externalOrderCode,
    });
    return response.data;
  },
};
