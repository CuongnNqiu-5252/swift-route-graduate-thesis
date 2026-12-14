import { CustomFieldRenderer } from '@/components/orders/custom-field-renderer';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import { fieldOptions, type CustomField, type CustomFieldDraft, type CustomFieldMetadata } from '@/domain/entities/custom-field.entity';
import { useLocale } from '@/i18n/provider';
import { customFieldRepository } from '@/infrastructure/repositories/custom-field.repository';
import { ApiError } from '@/lib/api';
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

const input = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-offset-2';
const typeLabels = {
  TEXT: 'Văn bản', NUMBER: 'Số', BOOLEAN: 'Có / Không', SELECT: 'Một lựa chọn', MULTI_SELECT: 'Nhiều lựa chọn',
  DATE: 'Ngày', TIME: 'Giờ', DATETIME: 'Ngày giờ', IMAGE: 'Hình ảnh',
};
const displayLabels: Record<string, string> = {
  INPUT: 'Một dòng', TEXTAREA: 'Nhiều dòng', NUMBER_INPUT: 'Nhập số', SLIDER: 'Thanh trượt', CHECKBOX: 'Ô chọn',
  SWITCH: 'Công tắc', RADIO: 'Nút chọn', DROPDOWN: 'Danh sách thả xuống', MULTI_DROPDOWN: 'Danh sách nhiều lựa chọn',
  CHECKBOX_GROUP: 'Nhóm ô chọn', DATE_PICKER: 'Chọn ngày', TIME_PICKER: 'Chọn giờ', DATETIME_PICKER: 'Chọn ngày giờ',
  IMAGE_UPLOAD: 'Tải ảnh lên',
};
const configLabels: Record<string, string> = {
  min: 'Nhỏ nhất', max: 'Lớn nhất', minLength: 'Ít nhất bao nhiêu ký tự', maxLength: 'Tối đa bao nhiêu ký tự',
  step: 'Bước', precision: 'Số chữ số thập phân', unit: 'Đơn vị', rows: 'Số dòng', placeholder: 'Nội dung gợi ý',
  trueLabel: 'Nhãn Có', falseLabel: 'Nhãn Không', minSelections: 'Số lựa chọn tối thiểu', maxSelections: 'Số lựa chọn tối đa',
  minDate: 'Ngày sớm nhất', maxDate: 'Ngày muộn nhất', minTime: 'Giờ sớm nhất', maxTime: 'Giờ muộn nhất',
  minDateTime: 'Thời điểm sớm nhất', maxDateTime: 'Thời điểm muộn nhất', minImages: 'Số ảnh tối thiểu',
  maxImages: 'Số ảnh tối đa', maxFileSizeMb: 'Dung lượng tối đa mỗi ảnh, MB',
};

const imageLimits: Record<string, { min: number; max: number }> = {
  maxFileSizeMb: { min: 1, max: 10 },
  minImages: { min: 0, max: 20 },
  maxImages: { min: 1, max: 20 },
};

function definition(field?: CustomField): CustomFieldDraft {
  if (field) {
    const { field_key, label, description, field_type, display_type, active, required, config, version } = field;
    return { field_key, label, description, field_type, display_type, active, required, config, version };
  }
  return { field_key: '', label: '', description: null, field_type: 'TEXT', display_type: 'INPUT', active: true, required: false, config: {} };
}

function FieldEditor({ field, metadata, close, onSaved }: {
  field?: CustomField;
  metadata: CustomFieldMetadata[];
  close: () => void;
  onSaved: (value: CustomField) => void;
}) {
  const [draft, setDraft] = useState(() => definition(field));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const configId = useId();
  const type = metadata.find((entry) => entry.type === draft.field_type);
  const options = fieldOptions(draft);

  function change(patch: Partial<CustomFieldDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function config(group: 'validation' | 'display', key: string, value: number | string | string[] | typeof options | undefined) {
    setDraft((current) => {
      const values: Record<string, typeof value> = { ...current.config[group], [key]: value };
      if (value === undefined) delete values[key];
      return { ...current, config: { ...current.config, [group]: values } };
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (draft.field_type === 'IMAGE'
      && Number(draft.config.validation?.minImages ?? 0) > Number(draft.config.validation?.maxImages ?? 5)) {
      setError('Số ảnh tối thiểu phải nhỏ hơn hoặc bằng số ảnh tối đa.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      onSaved(await customFieldRepository.save(draft, field?.id));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Không lưu được trường tùy chỉnh.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Tên trường
          <input className={input} required maxLength={120} value={draft.label} onChange={(event) => change({ label: event.target.value })} />
        </label>
        <label className="grid gap-1 text-sm">Mã trường
          <input className={input} required readOnly={Boolean(field)} pattern="[a-z][a-z0-9_]{0,63}" maxLength={64}
            value={draft.field_key} onChange={(event) => change({ field_key: event.target.value })} placeholder="ma_khach_hang" />
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">Mô tả
          <input className={input} maxLength={1000} value={draft.description ?? ''} onChange={(event) => change({ description: event.target.value || null })} />
        </label>
        <div className="grid gap-1 text-sm">Kiểu dữ liệu
          <CustomSelect aria-label="Kiểu dữ liệu" value={draft.field_type} options={metadata.map(({ type }) => ({ value: type, label: typeLabels[type] }))}
            onValueChange={(value) => {
              const next = metadata.find((entry) => entry.type === value);
              if (!next) return;
              change({ field_type: next.type, display_type: next.displays[0], config: {} });
            }} />
        </div>
        <div className="grid gap-1 text-sm">Kiểu hiển thị
          <CustomSelect aria-label="Kiểu hiển thị" value={draft.display_type}
            options={(type?.displays ?? []).map((value) => ({ value, label: displayLabels[value] ?? value }))}
            onValueChange={(display_type) => {
              const display = { ...draft.config.display };
              if (display_type !== 'TEXTAREA') delete display.rows;
              change({ display_type, config: { ...draft.config, display } });
            }} />
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.required} onChange={(event) => change({ required: event.target.checked })} /> Bắt buộc
        </label>
      </div>
      {(type?.validation.length || type?.display.length) ? <section className="space-y-3 border-t border-slate-200 pt-4">
        <h3 className="text-sm font-semibold">Cấu hình giá trị</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['validation', 'display'] as const).flatMap((group) => (type?.[group] ?? []).slice().sort().map((key) => {
            if (key === 'options' || key === 'allowedFormats' || (key === 'rows' && draft.display_type !== 'TEXTAREA')) return null;
            const kind = key.endsWith('DateTime') ? 'datetime-local' : key.endsWith('Date') ? 'date' : key.endsWith('Time') ? 'time'
              : group === 'display' && key !== 'rows' ? 'text' : 'number';
            const value = draft.config[group]?.[key];
            const limits = draft.field_type === 'IMAGE' ? imageLimits[key] : undefined;
            const invalid = limits && typeof value === 'number'
              && (!Number.isInteger(value) || value < limits.min || value > limits.max);
            const hintId = configId + '-' + key;
            return <div className="grid content-start gap-1" key={key}>
              <label className="grid gap-1 text-sm">{configLabels[key]}
                <input className={input} type={kind} min={limits?.min} max={limits?.max}
                  step={limits ? 1 : kind === 'number' ? 'any' : undefined}
                  aria-describedby={limits ? hintId : undefined} aria-invalid={invalid || undefined}
                  value={typeof value === 'number' || typeof value === 'string' ? value : ''}
                  onChange={(event) => config(group, key, event.target.value === '' ? undefined
                    : kind === 'number' ? event.target.valueAsNumber : event.target.value)} />
              </label>
              {limits && <span id={hintId} className={invalid ? 'text-xs text-rose-700' : 'text-xs text-slate-600'}>
                Số nguyên từ {limits.min} đến {limits.max}{key === 'maxFileSizeMb' ? ' MB' : ' ảnh'}
              </span>}
            </div>;
          }))}
        </div>
        {type?.validation.includes('allowedFormats') && <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-2 font-medium">Định dạng ảnh</legend>
          {['JPEG', 'PNG', 'WEBP'].map((format) => {
            const values = (draft.config.validation?.allowedFormats as string[] | undefined) ?? ['JPEG', 'PNG', 'WEBP'];
            return <label key={format} className="flex items-center gap-2"><input type="checkbox" checked={values.includes(format)}
              onChange={() => config('validation', 'allowedFormats', values.includes(format) ? values.filter((item) => item !== format) : [...values, format])} /> {format}</label>;
          })}
        </fieldset>}
        {type?.validation.includes('options') && <div className="grid gap-2">
          <h4 className="text-sm font-medium">Lựa chọn</h4>
          {options.map((option, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
              <input aria-label={'Mã lựa chọn ' + (index + 1)} className={input} placeholder="Mã" value={option.value} required
                onChange={(event) => config('validation', 'options', options.map((item, i) => i === index ? { ...item, value: event.target.value } : item))} />
              <input aria-label={'Tên lựa chọn ' + (index + 1)} className={input} placeholder="Tên hiển thị" value={option.label} required
                onChange={(event) => config('validation', 'options', options.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} />
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={option.active !== false}
                onChange={(event) => config('validation', 'options', options.map((item, i) => i === index ? { ...item, active: event.target.checked } : item))} /> Bật</label>
              {!option.value && !option.label && <Button type="button" size="sm" variant="outline"
                onClick={() => config('validation', 'options', options.filter((_, i) => i !== index))}>Bỏ dòng</Button>}
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="w-fit"
            onClick={() => config('validation', 'options', [...options, { value: '', label: '', active: true }])}>Thêm lựa chọn</Button>
        </div>}
      </section> : null}
      {draft.field_type !== 'IMAGE' && <section className="space-y-2 border-t border-slate-200 pt-4">
        <h3 className="text-sm font-semibold">Giá trị mặc định</h3>
        <CustomFieldRenderer field={{ ...draft, label: draft.label || 'Trường mới' }} value={draft.config.defaultValue} preview
          onChange={(defaultValue) => change({ config: { ...draft.config, defaultValue } })} />
        {draft.config.defaultValue != null && <Button type="button" size="sm" variant="outline"
          onClick={() => change({ config: { ...draft.config, defaultValue: undefined } })}>Xóa mặc định</Button>}
      </section>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" isLoading={busy}>Lưu</Button>
        <Button type="button" variant="outline" onClick={close} disabled={busy}>Hủy</Button>
      </div>
    </form>
  );
}

export function CustomFieldSettings({ canEdit }: { canEdit: boolean }) {
  const { t } = useLocale();
  const [data, setData] = useState<{ fields: CustomField[]; metadata: CustomFieldMetadata[] }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<CustomField | 'new'>();
  const [deleting, setDeleting] = useState<CustomField>();
  const [deleteError, setDeleteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragged, setDragged] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([customFieldRepository.list(controller.signal), customFieldRepository.metadata(controller.signal)]).then(
      ([fields, metadata]) => { if (!controller.signal.aborted) setData({ fields, metadata }); },
      (problem) => { if (!controller.signal.aborted) setError(problem.message || 'Không tải được trường tùy chỉnh.'); },
    );
    return () => controller.abort();
  }, [attempt]);

  async function move(id: string, index: number) {
    if (busy || !data || index < 0 || index >= data.fields.length) return;
    const reordered = [...data.fields];
    const from = reordered.findIndex((field) => field.id === id);
    if (from < 0 || from === index) return;
    reordered.splice(index, 0, reordered.splice(from, 1)[0]);
    setBusy(true);
    try {
      const fields = await customFieldRepository.reorder(reordered);
      setData({ ...data, fields });
    } catch (problem) {
      toast.error(problem instanceof Error ? problem.message : 'Không lưu được thứ tự.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteField(field: CustomField) {
    if (!canEdit || busy || !data) return false;
    setBusy(true);
    setDeleteError('');
    try {
      await customFieldRepository.deleteDefinition(field);
      setData({ ...data, fields: data.fields.filter((item) => item.id !== field.id) });
      toast.success(t('Đã xóa trường tùy chỉnh'));
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 409) {
        toast.error(t('Trường đã thay đổi. Hãy kiểm tra lại trước khi xóa.'));
        setData(undefined);
        setAttempt((value) => value + 1);
        return true;
      }
      setDeleteError(problem instanceof ApiError ? t(problem.message) : t('Không thể xóa trường tùy chỉnh.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(field: CustomField) {
    if (busy || editing || !data) return;
    setBusy(true);
    try {
      const saved = await customFieldRepository.save({ ...definition(field), active: !field.active }, field.id);
      setData({ ...data, fields: data.fields.map((item) => item.id === saved.id ? saved : item) });
    } catch (problem) {
      toast.error(problem instanceof Error ? problem.message : 'Không đổi được trạng thái trường tùy chỉnh.');
      if (problem instanceof ApiError && problem.status === 409) {
        setData(undefined);
        setAttempt((value) => value + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  if (error) return <div className="space-y-2"><p role="alert">{error}</p><Button type="button" variant="outline"
    onClick={() => { setError(''); setAttempt((value) => value + 1); }}>Thử lại</Button></div>;
  if (!data) return <LoadingSkeleton label="Đang tải trường tùy chỉnh…" className="max-w-4xl rounded-md border border-slate-200 bg-white p-4" />;

  return <section className="max-w-4xl space-y-4 rounded-md border border-slate-200 bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">Trường tùy chỉnh vận đơn</h2>
      {canEdit && <Button type="button" disabled={busy} onClick={() => setEditing('new')}><Plus size={16} /> Thêm trường</Button>}
    </div>
    {data.fields.length === 0 && <p className="text-sm text-slate-600">Doanh nghiệp chưa cấu hình trường tùy chỉnh.</p>}
    <ul className="divide-y divide-slate-200">
      {data.fields.map((field, index) => <li key={field.id}
        onDragOver={canEdit && dragged ? (event) => event.preventDefault() : undefined}
        onDrop={canEdit ? (event) => { event.preventDefault(); if (dragged) void move(dragged, index); setDragged(undefined); } : undefined}
        className="flex flex-wrap items-center gap-3 py-3">
        {canEdit && <span draggable={!busy} aria-hidden="true" title="Kéo để đổi thứ tự" className="cursor-grab text-slate-500"
          onDragStart={(event) => { event.dataTransfer.setData('text/plain', field.id); setDragged(field.id); }}
          onDragEnd={() => setDragged(undefined)}><GripVertical size={16} /></span>}
        <div className="min-w-36 flex-1 break-words">
          <p className="text-sm font-medium">{field.label}</p>
          <p className="text-xs text-slate-600">{typeLabels[field.field_type]} · {field.active ? 'Đang hoạt động' : 'Đã tắt'}{field.required ? ' · Bắt buộc' : ''}</p>
        </div>
        {canEdit && <div className="ml-auto flex items-center gap-1">
          <Button type="button" size="sm" variant="outline" aria-label={'Đưa lên ' + field.label} disabled={busy || index === 0} onClick={() => move(field.id, index - 1)}><ArrowUp size={15} /></Button>
          <Button type="button" size="sm" variant="outline" aria-label={'Đưa xuống ' + field.label} disabled={busy || index === data.fields.length - 1} onClick={() => move(field.id, index + 1)}><ArrowDown size={15} /></Button>
          <button type="button" role="switch" aria-checked={field.active} aria-disabled={busy}
            aria-label={'Trạng thái hoạt động của ' + field.label} onClick={() => void toggleActive(field)}
            className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 aria-disabled:cursor-wait aria-disabled:opacity-60">
            <span aria-hidden="true" className="relative h-5 w-9 rounded-full bg-slate-500 motion-safe:transition-colors group-hover:bg-slate-600 group-aria-checked:bg-teal-700 group-aria-checked:group-hover:bg-teal-800">
              <span className="absolute left-0.5 top-0.5 size-4 rounded-full bg-white motion-safe:transition-transform group-aria-checked:translate-x-4" />
            </span>
          </button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(field)}>Sửa</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy}
            aria-label={`${t('Xóa trường')} ${field.label}`}
            className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
            onClick={() => { setDeleteError(''); setDeleting(field); }}>
            <Trash2 size={15} aria-hidden="true" />{t('Xóa')}
          </Button>
        </div>}
      </li>)}
    </ul>
    {canEdit && deleting && (
      <ConfirmationDialog
        title={t('Xóa trường tùy chỉnh?')}
        description={`“${deleting.label}” ${t('sẽ bị xóa vĩnh viễn. Nếu muốn dùng lại sau, bạn có thể tắt trường.')}`}
        confirmLabel={t('Xóa trường')}
        cancelLabel={t('Hủy')}
        destructive
        onCancel={() => setDeleting(undefined)}
        onConfirm={() => deleteField(deleting)}
      >
        {deleteError && <p role="alert" className="mt-3 text-sm text-rose-700">{deleteError}</p>}
      </ConfirmationDialog>
    )}
    <Modal open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(undefined); }} title={editing === 'new' ? 'Thêm trường tùy chỉnh' : 'Sửa trường tùy chỉnh'} className="max-w-2xl">
      {editing && <FieldEditor field={editing === 'new' ? undefined : editing} metadata={data.metadata} close={() => setEditing(undefined)}
        onSaved={(field) => {
          const fields = data.fields.some((item) => item.id === field.id)
            ? data.fields.map((item) => item.id === field.id ? field : item)
            : [...data.fields, field];
          setData({ ...data, fields });
          setEditing(undefined);
        }} />}
    </Modal>
  </section>;
}
