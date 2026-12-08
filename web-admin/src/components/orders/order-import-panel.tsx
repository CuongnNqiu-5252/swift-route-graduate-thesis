'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { AlertCircle, Cloud, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';

import { selectOrderImportAddress } from '@/application/order-import-address';
import { exportOrderCsvErrors, orderImportIssue, readOrderCsv } from '@/application/order-import-csv';
import LocationMapPicker from '@/components/locations/location-map-picker';
import { DriveCsvPicker } from '@/components/orders/drive-csv-picker';
import { OrderImportReview, type ImportReviewRow } from '@/components/orders/order-import-review';
import { Button } from '@/components/ui/button';
import type { OrderPriority } from '@/domain/entities/order.entity';
import { useLocale } from '@/i18n/provider';
import { goongMapsClient } from '@/infrastructure/maps/goong-maps.client';
import {
  orderImportRepository, type ImportAddress, type ImportRow, type PendingAddress,
} from '@/infrastructure/repositories/order-import.repository';

const panel = 'space-y-4 rounded-xl border border-slate-200 bg-white p-4';
const input = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900';
function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function locateAddress(address: string, allowSuggestion: boolean, signal?: AbortSignal) {
  const session = crypto.randomUUID();
  const candidates = await goongMapsClient.searchPlaces(address, undefined, session, signal);
  const selection = selectOrderImportAddress(address, candidates, allowSuggestion);
  if (!selection) return null;

  const { candidate, isSuggestion } = selection;
  const detail = await goongMapsClient.getPlaceDetail(candidate.place_id, session, signal);
  if (!detail || !(Math.abs(detail.lat) <= 90 && Math.abs(detail.lng) <= 180)) return null;

  const resolvedAddress = detail.address.trim() || candidate.description.trim();
  if (isSuggestion && (!resolvedAddress || resolvedAddress.length > 500)) return null;
  return { ...detail, address: resolvedAddress, isSuggestion };
}

function hasCoordinates(row: ImportRow) {
  return row.deliveryLat != null && row.deliveryLng != null
    && Math.abs(row.deliveryLat) <= 90 && Math.abs(row.deliveryLng) <= 180;
}

async function resolveAddress(row: ImportRow, signal: AbortSignal) {
  if (hasCoordinates(row) || row.deliveryAddress.length < 3 || row.deliveryAddress.length > 500) return null;
  try {
    return await locateAddress(row.deliveryAddress, true, signal);
  } catch {
    return null;
  }
}

type PreparedFile = Awaited<ReturnType<typeof readOrderCsv>>;
type LocationMatch = NonNullable<Awaited<ReturnType<typeof resolveAddress>>>;

export function OrderImportPanel({
  onImported, onDiscard, prepared, resolveCoordinates = true, stopOnCsvErrors = false, inModal = false,
}: {
  onImported?: () => void;
  onDiscard?: () => void;
  prepared?: PreparedFile;
  resolveCoordinates?: boolean;
  stopOnCsvErrors?: boolean;
  inModal?: boolean;
}) {
  const { t } = useLocale();
  const [localPreview, setPreview] = useState<PreparedFile | null>(null);
  const preview = prepared ?? localPreview;
  const [lookups, setLookups] = useState<{ source: PreparedFile; matches: Map<number, LocationMatch> }>();
  const [dismissedSuggestions, setDismissedSuggestions] = useState<{ source: PreparedFile; lines: Set<number> }>();
  const [priorityOverrides, setPriorityOverrides] = useState<Record<number, OrderPriority>>({});
  const [submission, setSubmission] = useState<{ source: PreparedFile; rows: ImportReviewRow[] }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloadingErrors, setDownloadingErrors] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const shouldResolve = Boolean(resolveCoordinates && preview?.rows.some((row) =>
    !hasCoordinates(row) && row.deliveryAddress.length >= 3 && row.deliveryAddress.length <= 500));
  const matches = shouldResolve && lookups?.source === preview ? lookups?.matches : undefined;
  const dismissedLines = dismissedSuggestions?.source === preview ? dismissedSuggestions?.lines : undefined;
  const checking = shouldResolve && !matches;
  const blocked = stopOnCsvErrors && Boolean(preview?.errors.length);
  const results = submission?.source === preview ? submission?.rows : undefined;

  useEffect(() => {
    if (!preview || !shouldResolve) return;
    const controller = new AbortController();
    async function geocode(source: PreparedFile) {
      const matches = new Map<number, LocationMatch>();
      for (let i = 0; i < source.rows.length && !controller.signal.aborted; i += 6) {
        await Promise.all(source.rows.slice(i, i + 6).map(async (row) => {
          const detail = await resolveAddress(row, controller.signal);
          if (detail) matches.set(row.line, detail);
        }));
      }
      if (!controller.signal.aborted) setLookups({ source, matches });
    }
    void geocode(preview);
    return () => controller.abort();
  }, [preview, shouldResolve]);

  async function choose(file?: File) {
    setPreview(null);
    setDismissedSuggestions(undefined);
    setPriorityOverrides({});
    setSubmission(undefined);
    setError('');
    if (!file) return;
    setBusy(true);
    try {
      setPreview(/\.xlsx$/i.test(file.name)
        ? await orderImportRepository.previewExcel(file) : await readOrderCsv(file));
    } catch (failure) {
      setError(errorMessage(failure, 'Không thể đọc file.'));
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    setPreview(null);
    setLookups(undefined);
    setDismissedSuggestions(undefined);
    setPriorityOverrides({});
    setSubmission(undefined);
    setError('');
    onDiscard?.();
  }

  function toggleSuggestion(line: number) {
    if (!preview) return;
    setDismissedSuggestions((previous) => {
      const lines = new Set(previous?.source === preview ? previous.lines : []);
      if (!lines.delete(line)) lines.add(line);
      return { source: preview, lines };
    });
  }

  const reviewRows: ImportReviewRow[] = preview ? [
    ...preview.errors,
    ...preview.rows.map((row): ImportReviewRow => {
      const matched = matches?.get(row.line);
      const selected = matched?.isSuggestion && dismissedLines?.has(row.line) ? undefined : matched;
      const priority = priorityOverrides[row.line] ?? row.priority ?? 'NORMAL';
      const rowWithPriority = { ...row, priority };
      return {
        line: row.line,
        externalOrderCode: row.externalOrderCode,
        status: selected ? (selected.isSuggestion ? 'SUGGESTED' : 'GEOCODED') : hasCoordinates(row) && row.deliveryAddress.trim()
          ? 'COORDINATES' : checking && row.deliveryAddress.length >= 3
            && row.deliveryAddress.length <= 500 && !hasCoordinates(row) ? 'CHECKING' : 'NEEDS_ADDRESS',
        data: selected ? { ...rowWithPriority, deliveryLat: selected.lat, deliveryLng: selected.lng } : rowWithPriority,
        matchedAddress: matched?.isSuggestion ? undefined : matched?.address,
        suggestedAddress: matched?.isSuggestion ? matched.address : undefined,
      };
    }),
  ].sort((a, b) => a.line - b.line) : [];

  async function downloadErrors() {
    if (!preview || downloadingErrors) return;
    const issues = (results ?? reviewRows)
      .filter((row) => row.status === 'INVALID')
      .map((row) => {
        const issue = orderImportIssue(row.line, row.message ?? '');
        return { ...issue, message: t(issue.message || 'Kiểm tra giá trị của dòng này.') };
      });
    if (!issues.length) return;

    setDownloadingErrors(true);
    setError('');
    try {
      const isExcel = /\.xlsx$/i.test(preview.name);
      const report = isExcel
        ? await orderImportRepository.exportExcelErrors(preview.file, issues)
        : await exportOrderCsvErrors(preview.file, issues);
      const url = URL.createObjectURL(report);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${preview.name.replace(/\.[^.]+$/, '')}-dong-loi.${isExcel ? 'xlsx' : 'csv'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(errorMessage(failure, 'Không thể tải dòng lỗi. Vui lòng thử lại.'));
    } finally {
      setDownloadingErrors(false);
    }
  }

  async function submit() {
    if (!preview?.rows.length || results || busy || driveBusy || blocked || checking) return;
    setBusy(true);
    setError('');
    try {
      const byLine = new Map(reviewRows.map((row) => [row.line, row]));
      const rows = reviewRows.flatMap(({ data, status, suggestedAddress }) => {
        if (!data) return [];
        return [status === 'SUGGESTED' && suggestedAddress ? { ...data, deliveryAddress: suggestedAddress } : data];
      });
      const imported = await orderImportRepository.submit(rows);
      setSubmission({
        source: preview,
        rows: [...preview.errors, ...imported.map((result) => ({ ...byLine.get(result.line), ...result }))]
          .sort((a, b) => a.line - b.line),
      });
      onImported?.();
    } catch (failure) {
      setError(errorMessage(failure, 'Không thể hoàn tất lần nhập. Vui lòng thử lại.'));
    } finally {
      setBusy(false);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || driveBusy) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || driveBusy) return;
    event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (busy || driveBusy) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      setError('Vui lòng chọn file Excel (.xlsx) hoặc CSV.');
      return;
    }
    void choose(file);
  }

  return (
    <section className={inModal ? 'space-y-4' : panel} aria-labelledby={inModal ? undefined : 'order-import-heading'}>
      <div className={inModal ? 'flex flex-wrap items-center justify-end gap-2' : 'flex flex-wrap items-center justify-between gap-2'}>
        {!inModal && (
          <h2 id="order-import-heading" className="font-semibold text-slate-950">
            {t('Nhập đơn từ Excel hoặc CSV')}
          </h2>
        )}
        <a
          href="/templates/order-import.xlsx"
          download
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[#17766c] transition-colors hover:text-[#125d55] hover:underline underline-offset-4"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('Tải file Excel mẫu')}
        </a>
      </div>
      {!prepared && (
        <div>
          <input
            ref={fileInputRef}
            id="order-import-file"
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            disabled={busy || driveBusy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void choose(file);
            }}
            className="sr-only"
          />

          {!preview ? (
            <div
              role="button"
              tabIndex={busy || driveBusy ? -1 : 0}
              aria-disabled={busy || driveBusy}
              onClick={() => {
                if (!busy && !driveBusy) fileInputRef.current?.click();
              }}
              onKeyDown={(event) => {
                if (busy || driveBusy) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#17766c] focus-visible:ring-offset-2 ${
                busy || driveBusy
                  ? 'pointer-events-none border-slate-200 bg-slate-50/80 opacity-70'
                  : isDragging
                    ? 'cursor-copy border-[#17766c] bg-[#17766c]/[0.06] ring-4 ring-[#17766c]/10'
                    : 'cursor-pointer border-slate-300 bg-slate-50/70 hover:border-[#17766c]/60 hover:bg-[#17766c]/[0.02]'
              }`}
            >
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl border bg-white transition-colors ${
                  isDragging
                    ? 'border-[#17766c]/40 text-[#17766c]'
                    : 'border-slate-200 text-[#17766c]'
                }`}
              >
                {busy || driveBusy ? (
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                ) : isDragging ? (
                  <Upload className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <FileSpreadsheet className="h-6 w-6" aria-hidden="true" />
                )}
              </div>

              <p className="mt-3.5 text-sm font-semibold text-slate-900">
                {driveBusy
                  ? t('Đang lấy file từ Google Drive…')
                  : busy
                    ? t('Đang đọc file vận đơn…')
                    : isDragging
                      ? t('Thả file Excel hoặc CSV vào đây')
                      : t('Kéo thả file Excel hoặc CSV vào đây')}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {t('hoặc chọn file từ máy tính hay Google Drive')}
              </p>

              <div
                className="mt-5 grid w-full max-w-md grid-cols-1 gap-3 sm:grid-cols-2"
                onClick={(event) => event.stopPropagation()}
              >
                <Button
                  type="button"
                  size="md"
                  disabled={busy || driveBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 w-full cursor-pointer rounded-md bg-[#17766c] text-white hover:bg-[#136159]"
                >
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {t('Chọn file Excel hoặc CSV')}
                </Button>
                <DriveCsvPicker
                  disabled={busy || driveBusy}
                  onFile={choose}
                  onBusy={setDriveBusy}
                  onError={setError}
                  className="w-full"
                  buttonSize="md"
                  buttonClassName="h-10 w-full rounded-md border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                  icon={<Cloud className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />}
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || driveBusy}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 cursor-pointer rounded-md border-slate-300 text-slate-800 hover:bg-slate-50"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t('Chọn file khác')}
              </Button>
              <DriveCsvPicker
                disabled={busy || driveBusy}
                onFile={choose}
                onBusy={setDriveBusy}
                onError={setError}
                buttonSize="sm"
                buttonClassName="h-9 rounded-md border-slate-300 text-slate-800 hover:bg-slate-50"
                icon={<Cloud className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />}
              />
              {driveBusy && <p role="status" className="text-sm text-slate-700">{t('Đang lấy file từ Google Drive…')}</p>}
            </div>
          )}
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t(error)}</span>
        </div>
      )}
      {preview && <OrderImportReview
        key={results ? 'saved' : preview.name}
        fileName={preview.name}
        rows={results ?? reviewRows}
        saved={Boolean(results)}
        checking={checking}
        saving={busy}
        downloadingErrors={downloadingErrors}
        blocked={blocked}
        onSave={() => void submit()}
        onDiscard={discard}
        onDownloadErrors={() => void downloadErrors()}
        onToggleSuggestion={toggleSuggestion}
        onPriorityChange={(line, nextPriority) => {
          setPriorityOverrides((previous) => ({ ...previous, [line]: nextPriority }));
        }}
        renderPending={(row) => <PendingRowActions row={row} onResolved={(status, address) => {
          setSubmission((previous) => previous?.source === preview ? {
            ...previous,
            rows: previous.rows.map((item) => item.line === row.line ? {
              ...item, status, data: address ? { ...row, ...address } : row,
              matchedAddress: address ? undefined : item.matchedAddress,
              suggestedAddress: undefined,
            } : item),
          } : previous);
          onImported?.();
        }} />}
      />}
    </section>
  );
}

export type OpenPendingAddressEditor = (
  row: PendingAddress, onSaved: (address: ImportAddress) => void, trigger: HTMLButtonElement,
) => void;

export function OrderImportAddressQueue({ revision, onCompleted, onEditAddress }: {
  revision: number;
  onCompleted: () => void;
  onEditAddress?: OpenPendingAddressEditor;
}) {
  const { t } = useLocale();
  const [cursor, setCursor] = useState(['']);
  const [page, setPage] = useState<{ key: string; rows: PendingAddress[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  const after = cursor.at(-1) ?? '';
  const key = JSON.stringify([after, revision, retry]);

  useEffect(() => {
    let active = true;
    orderImportRepository.pending(after).then(
      (rows) => { if (active) setPage({ key, rows }); },
      (error) => {
        if (active) setPage({ key, rows: [], error: errorMessage(error, 'Không thể tải danh sách địa chỉ.') });
      },
    );
    return () => { active = false; };
  }, [after, key]);

  const current = page?.key === key ? page : undefined;
  const rows = current?.rows.slice(0, 50) ?? [];
  return (
    <section className={panel} aria-label={t('Cần bổ sung địa chỉ')}>
      {!current && <p role="status" className="text-sm text-slate-600">{t('Đang tải...')}</p>}
      {current?.error && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-red-700">{t(current.error)}</p>
          <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>{t('Thử lại')}</Button>
        </div>
      )}
      {current && !current.error && !rows.length && (
        <p className="text-sm text-slate-600">{t('Không có dòng nhập nào cần bổ sung địa chỉ.')}</p>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-slate-200">
          {rows.map((row) => (
            <li key={row.externalOrderCode} className="py-3">
              <p className="break-all text-sm font-medium text-slate-900">{row.externalOrderCode}</p>
              <PendingRowActions row={row} onResolved={onCompleted} onEditAddress={onEditAddress} />
            </li>
          ))}
        </ul>
      )}
      {(cursor.length > 1 || (current?.rows.length ?? 0) > 50) && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={cursor.length === 1}
            onClick={() => setCursor((values) => values.slice(0, -1))}>{t('Trang trước')}</Button>
          <Button size="sm" variant="outline" disabled={(current?.rows.length ?? 0) <= 50}
            onClick={() => setCursor((values) => [...values, rows[49].externalOrderCode])}>{t('Trang sau')}</Button>
        </div>
      )}
    </section>
  );
}

function PendingRowActions({ row, onResolved, onEditAddress }: {
  row: PendingAddress;
  onResolved: (status: 'CREATED' | 'CANCELLED', address?: ImportAddress) => void;
  onEditAddress?: OpenPendingAddressEditor;
}) {
  const { t } = useLocale();
  const [mode, setMode] = useState<'edit' | 'cancel'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      if (await orderImportRepository.cancel(row.externalOrderCode)) onResolved('CANCELLED');
      else setError('Dòng này đã được xử lý. Hãy làm mới danh sách.');
    } catch (failure) {
      setError(errorMessage(failure, 'Không thể hủy dòng nhập. Vui lòng thử lại.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 break-words text-sm text-slate-600">
          {row.recipientName} · {row.deliveryAddress || t('Thiếu địa chỉ')}
        </p>
        {!mode && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={(event) => {
            if (onEditAddress) onEditAddress(row, (address) => onResolved('CREATED', address), event.currentTarget);
            else setMode('edit');
          }}>{t('Bổ sung địa chỉ')}</Button>
          <Button size="sm" variant="outline" className="text-red-700" onClick={() => setMode('cancel')}>{t('Hủy dòng nhập')}</Button>
        </div>}
      </div>
      {mode === 'edit' && <AddressEditor row={row} onClose={() => setMode(undefined)} onSaved={(address) => onResolved('CREATED', address)} />}
      {mode === 'cancel' && (
        <div className="space-y-2 rounded-md border border-slate-200 p-3">
          <p className="text-sm text-slate-800">{t('Hủy dòng nhập này? Bạn có thể nhập lại từ CSV sau.')}</p>
          {error && <p role="alert" className="text-sm text-red-700">{t(error)}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setMode(undefined); setError(''); }}>{t('Giữ lại')}</Button>
            <Button size="sm" variant="outline" className="text-red-700" isLoading={busy} onClick={() => void cancel()}>{t('Xác nhận hủy dòng')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function AddressEditor({ row, onClose, onSaved }: { row: PendingAddress; onClose: () => void; onSaved: (address: ImportAddress) => void }) {
  const { t } = useLocale();
  const [address, setAddress] = useState(row.deliveryAddress ?? '');
  const [point, setPoint] = useState<{ lat: number; lng: number }>();
  const [resolving, setResolving] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  return (
    <form className="space-y-3 border-t border-slate-200 pt-4" onSubmit={async (event) => {
      event.preventDefault();
      if (!point || !address.trim() || resolving || lookingUp || saving) return;
      setSaving(true);
      setError('');
      try {
        const resolved = {
          deliveryAddress: address.trim(), deliveryLat: point.lat, deliveryLng: point.lng,
        };
        await orderImportRepository.complete(row.externalOrderCode, resolved);
        onSaved(resolved);
      } catch (failure) {
        setError(errorMessage(failure, 'Không thể tạo vận đơn. Vui lòng thử lại.'));
      } finally {
        setSaving(false);
      }
    }}>
      <h3 className="font-semibold text-slate-950">{row.externalOrderCode} · {t('Bổ sung địa chỉ')}</h3>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="block min-w-0 flex-1 text-sm font-medium">
          {t('Địa chỉ giao hàng')}
          <input required value={address} maxLength={500} disabled={lookingUp || saving} className={`mt-1 ${input}`}
            onChange={(event) => {
              setAddress(event.target.value);
              setPoint(undefined);
              setError('');
            }} />
        </label>
        <Button size="sm" type="button" variant="outline" isLoading={lookingUp}
          disabled={address.trim().length < 3 || saving || resolving} onClick={async () => {
            if (lookingUp) return;
            setLookingUp(true);
            setPoint(undefined);
            setError('');
            try {
              const match = await locateAddress(address.trim(), false);
              if (match) setPoint({ lat: match.lat, lng: match.lng });
              else setError('Chưa xác định được điểm giao. Hãy chọn vị trí trên bản đồ.');
            } catch {
              setError('Không thể tra địa chỉ. Hãy thử lại hoặc chọn vị trí trên bản đồ.');
            } finally {
              setLookingUp(false);
            }
          }}>{t('Tìm điểm giao')}</Button>
      </div>
      <p className="text-sm text-slate-600">{t('Tìm địa chỉ hoặc chọn điểm giao trên bản đồ.')}</p>
      <LocationMapPicker lat={point?.lat ?? 10.7769} lng={point?.lng ?? 106.7009} address={address}
        hasSelection={Boolean(point)} onResolvingChange={setResolving}
        onChange={(lat, lng, found) => {
          if (lookingUp || saving) return;
          setPoint({ lat, lng });
          setError('');
          if (found && !address.trim()) setAddress(found);
        }} />
      {error && <p role="alert" className="text-sm text-red-700">{t(error)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" isLoading={saving} disabled={!point || !address.trim() || resolving || lookingUp}>{t('Lưu và tạo vận đơn')}</Button>
        <Button size="sm" type="button" variant="outline" onClick={onClose} disabled={saving}>{t('Đóng')}</Button>
      </div>
    </form>
  );
}
