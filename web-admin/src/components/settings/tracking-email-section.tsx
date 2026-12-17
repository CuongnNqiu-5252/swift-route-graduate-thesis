'use client';

import { LoadingSkeleton } from '@/components/ui/loading-skeleton';

import type { CustomField } from '@/domain/entities/custom-field.entity';
import { customFieldRepository } from '@/infrastructure/repositories/custom-field.repository';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/select';
import { useLocale } from '@/i18n/provider';
import {
  trackingConfigRepository, type TrackingConfig, type TrackingEmailPreview,
} from '@/infrastructure/repositories/tracking-config.repository';
import { Eye, Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { TrackingEmailEditor } from './tracking-email-editor';

const fieldClass = 'block h-11 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:bg-slate-50';

export function TrackingEmailSection({ tenantId, canEdit }: { tenantId: string; canEdit: boolean }) {
  const { t } = useLocale();
  const [fields, setFields] = useState<CustomField[]>([]);
  const [draft, setDraft] = useState<TrackingConfig>();
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  const [request, setRequest] = useState<'save' | 'preview'>();
  const [preview, setPreview] = useState<TrackingEmailPreview>();

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      trackingConfigRepository.get(tenantId, controller.signal),
      customFieldRepository.list(controller.signal),
    ]).then(
      ([config, availableFields]) => {
        if (!controller.signal.aborted) {
          setFields(availableFields);
          setDraft(config.email_trigger === 'ON_DISPATCH' ? config : { ...config, email_trigger: 'NONE' });
        }
      },
      () => { if (!controller.signal.aborted) setLoadError(true); },
    );
    return () => controller.abort();
  }, [tenantId, attempt]);

  if (loadError) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-rose-700">{t('Không thể tải cấu hình email theo dõi.')}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          setLoadError(false);
          setAttempt((value) => value + 1);
        }}>{t('Thử lại')}</Button>
      </div>
    );
  }
  if (!draft) return <LoadingSkeleton label={t('Đang tải cấu hình email theo dõi…')} variant="form" className="max-w-4xl" />;

  const busy = Boolean(request);
  const editable = canEdit && !busy;

  function update(patch: Partial<TrackingConfig>) {
    setDraft((current) => current && { ...current, ...patch });
    setPreview(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !editable) return;
    if (draft.email_body.length > 32_000) {
      toast.error(t('Nội dung email vượt quá độ dài cho phép.'));
      return;
    }
    if (draft.email_trigger !== 'NONE') {
      const html = new DOMParser().parseFromString(draft.email_body, 'text/html');
      if (!draft.email_subject.trim() || !html.querySelector('span[data-variable="PUBLIC_TRACKING"]')) {
        toast.error(t('Nhập tiêu đề và chèn biến Liên kết theo dõi trước khi bật gửi email.'));
        return;
      }
    }
    setRequest('save');
    try {
      const saved = await trackingConfigRepository.save(tenantId, draft);
      setDraft(saved);
      setRevision((value) => value + 1);
      setPreview(undefined);
      toast.success(t('Đã lưu cấu hình email theo dõi.'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Không thể lưu cấu hình email theo dõi.'));
    } finally {
      setRequest(undefined);
    }
  }

  async function showPreview() {
    if (!draft || busy) return;
    setRequest('preview');
    try {
      setPreview(await trackingConfigRepository.preview(tenantId, draft));
    } catch {
      toast.error(t('Không thể tạo bản xem trước email.'));
    } finally {
      setRequest(undefined);
    }
  }

  return (
    <form onSubmit={save} className="max-w-4xl space-y-5 rounded-sm border border-slate-200 bg-white p-4 sm:p-6">
      <h2 className="text-base font-semibold text-slate-950">{t('Email theo dõi đơn hàng')}</h2>
      <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <label htmlFor="tracking-email-trigger" className="text-sm font-medium text-slate-900">{t('Thời điểm gửi')}</label>
          <CustomSelect
            id="tracking-email-trigger"
            aria-label={t('Thời điểm gửi')}
            disabled={!editable}
            value={draft.email_trigger}
            onValueChange={(value) => update({ email_trigger: value as TrackingConfig['email_trigger'] })}
            options={[
              { value: 'NONE', label: t('Tắt gửi email') },
              { value: 'ON_DISPATCH', label: t('Khi điều phối tuyến') },
            ]}
            className="h-11 rounded-md"
          />
        </div>
        <div className="grid content-start gap-1">
          <label htmlFor="tracking-email-sender" className="text-sm font-medium text-slate-900">{t('Tên hiển thị người gửi')}</label>
          <input id="tracking-email-sender" className={fieldClass} maxLength={255} value={draft.email_sender_name}
            onChange={(event) => update({ email_sender_name: event.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Input label={t('Tiêu đề email')} maxLength={255} required={draft.email_trigger !== 'NONE'}
            value={draft.email_subject} onChange={(event) => update({ email_subject: event.target.value })} />
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-800 sm:col-span-2">
          <input type="checkbox" className="h-4 w-4 accent-blue-700" checked={draft.disclose_eta}
            onChange={(event) => update({ disclose_eta: event.target.checked })} />
          {t('Hiện giờ giao dự kiến trên trang theo dõi')}
        </label>
      </fieldset>
      <div className="space-y-2">
        <p id="tracking-email-content-label" className="text-sm font-medium text-slate-900">{t('Nội dung email')}</p>
        <TrackingEmailEditor key={revision} fields={fields} html={draft.email_body} disabled={!editable}
          onChange={(email_body) => update({ email_body })} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
        <Button type="button" variant="outline" onClick={showPreview} disabled={busy} isLoading={request === 'preview'}>
          <Eye size={16} aria-hidden="true" />{t('Xem trước email')}
        </Button>
        {canEdit && (
          <Button type="submit" disabled={!editable} isLoading={request === 'save'}>
            <Save size={16} aria-hidden="true" />{t('Lưu cài đặt')}
          </Button>
        )}
      </div>
      {preview && (
        <section aria-label={t('Xem trước email')} className="rounded-sm border border-slate-200">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
            <h3 className="break-words text-sm font-semibold text-slate-950">{preview.subject || t('Chưa có tiêu đề')}</h3>
          </div>
          <iframe title={t('Nội dung email mẫu')} className="h-52 w-full" sandbox=""
            srcDoc={'<!doctype html><meta charset="utf-8"><style>'
              + 'body{font:14px/1.6 system-ui;color:#0f172a;margin:16px;overflow-wrap:anywhere}a{color:#1d4ed8;pointer-events:none}'
              + '</style>' + preview.body} />
        </section>
      )}
    </form>
  );
}
