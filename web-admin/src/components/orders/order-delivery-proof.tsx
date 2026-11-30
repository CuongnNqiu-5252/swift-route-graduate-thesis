import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import type { OrderTimeline } from '@/domain/entities/order.entity';
import { useLocale } from '@/i18n/provider';
import { orderRepository } from '@/infrastructure/repositories/order.repository';
import { Maximize2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

function ProofImage({ src, label }: { src: string; label: string }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [imageError, setImageError] = useState(false);

  if (imageError) {
    return <p className="text-sm text-slate-600">{t('Không tải được ảnh bằng chứng')}</p>;
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setZoomed(false);
      }}
      title={label}
      className="max-w-4xl"
      bodyClassName="p-4"
      trigger={(
        <button
          type="button"
          className="w-full cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white text-left hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" onError={() => setImageError(true)} className="h-28 w-full object-contain p-2" />
          <span className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-sm font-medium text-slate-700">
            {label}
            <Maximize2 aria-hidden="true" className="size-4 shrink-0" />
          </span>
        </button>
      )}
    >
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          aria-pressed={zoomed}
          className="rounded-md border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-700"
          onClick={() => setZoomed((value) => !value)}
        >
          {zoomed ? t('Thu nhỏ') : t('Phóng to')}
        </button>
      </div>
      <div className="max-h-[65dvh] overflow-auto rounded-md border border-slate-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={label}
          className={zoomed ? 'w-[180%] max-w-none' : 'mx-auto max-h-[64dvh] w-full object-contain'}
        />
      </div>
    </Modal>
  );
}

function SignatureImage({ orderId, attemptId }: { orderId: string; attemptId: string }) {
  const { t } = useLocale();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ url: string } | { failed: true }>();

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    orderRepository.getDeliverySignature(orderId, attemptId, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResult({ url: objectUrl });
      },
      () => {
        if (!controller.signal.aborted) setResult({ failed: true });
      },
    );
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [orderId, attemptId, retry]);

  if (!result) return <p role="status" className="text-sm text-slate-600">{t('Đang tải chữ ký…')}</p>;
  if ('url' in result) return <ProofImage src={result.url} label={t('Chữ ký người nhận')} />;
  return (
    <div className="text-sm text-slate-600">
      <p>{t('Không tải được chữ ký')}</p>
      <button
        type="button"
        className="mt-1 font-medium text-teal-800 underline underline-offset-2"
        onClick={() => {
          setResult(undefined);
          setRetry((value) => value + 1);
        }}
      >
        {t('Thử lại')}
      </button>
    </div>
  );
}

function ProofField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-900">{children || '—'}</dd>
    </div>
  );
}

export function OrderDeliveryProof({
  timeline,
  dateTime,
}: {
  timeline: OrderTimeline;
  dateTime: Intl.DateTimeFormat;
}) {
  const { t } = useLocale();
  const [selectedId, setSelectedId] = useState<string>();
  const proofs = timeline.delivery_proofs;
  const proof = proofs.find((entry) => entry.attempt_id === selectedId) ?? proofs[0];
  const photo = proof ? proof.photo_url : timeline.latest_proof_url;

  return (
    <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-900">{t('Bằng chứng giao hàng')}</h3>
        {proofs.length > 1 && (
          <CustomSelect
            aria-label={t('Lần giao')}
            size="sm"
            value={proof.attempt_id}
            onValueChange={setSelectedId}
            options={proofs.map((entry) => ({
              value: entry.attempt_id,
              label: `${t('Lần giao')} ${entry.attempt_number} · ${entry.outcome === 'SUCCESS' ? t('Giao thành công') : t('Giao thất bại')}`,
            }))}
            className="w-auto max-w-full"
          />
        )}
      </div>
      {proof && (
        <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <ProofField label={t('Người nhận thực tế')}>{proof.actual_recipient_name}</ProofField>
          <ProofField label={t('Thời gian xác nhận')}>
            {proof.confirmed_at && dateTime.format(new Date(proof.confirmed_at))}
          </ProofField>
          <ProofField label={t('Vị trí xác nhận')}>
            {proof.latitude != null && proof.longitude != null
              ? `${proof.latitude.toFixed(5)}, ${proof.longitude.toFixed(5)}`
              : null}
          </ProofField>
          <ProofField label={t('Ghi chú của tài xế')}>{proof.notes}</ProofField>
        </dl>
      )}
      {(proof?.has_signature || photo) && (
        <div className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
          {proof?.has_signature && (
            <SignatureImage key={proof.attempt_id} orderId={timeline.order_id} attemptId={proof.attempt_id} />
          )}
          {photo && <ProofImage key={photo} src={photo} label={t('Ảnh bằng chứng giao hàng (POD)')} />}
        </div>
      )}
      {!proof && !photo && <p className="text-sm text-slate-500">{t('Chưa có bằng chứng giao hàng')}</p>}
    </section>
  );
}
