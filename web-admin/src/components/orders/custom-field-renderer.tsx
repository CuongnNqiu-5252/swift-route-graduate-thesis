import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import { fieldOptions, formatFieldValue, type CustomFieldDraft, type CustomFieldValue } from '@/domain/entities/custom-field.entity';
import { customFieldRepository } from '@/infrastructure/repositories/custom-field.repository';
import { useLocale } from '@/i18n/provider';
import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { CheckboxItem, ItemIndicator } from '@radix-ui/react-dropdown-menu';

const inputClass = 'min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-offset-2';

function FieldImages({ urls, label, onRemove }: {
  urls: string[];
  label: string;
  onRemove?: (url: string) => void;
}) {
  const [open, setOpen] = useState<string>();
  const { t } = useLocale();
  return (
    <div className="flex flex-wrap gap-3">
      {urls.map((url, i) => (
        <div key={url} className="grid gap-1">
          <button type="button" className="cursor-zoom-in overflow-hidden rounded-md border border-slate-200" onClick={() => setOpen(url)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label + ' ' + (i + 1)} className="size-20 object-cover" />
          </button>
          {onRemove && <Button type="button" size="sm" variant="outline" onClick={() => onRemove(url)}>{t('Xóa ảnh')}</Button>}
        </div>
      ))}
      <Modal open={Boolean(open)} onOpenChange={(value) => { if (!value) setOpen(undefined); }} title={label} className="max-w-4xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {open && <img src={open} alt={label} className="mx-auto max-h-[75dvh] w-full object-contain" />}
      </Modal>
    </div>
  );
}

export function CustomFieldRenderer({ field, value, fieldId, onChange, onUpload, required, preview = false }: {
  field: CustomFieldDraft;
  value?: CustomFieldValue;
  fieldId?: string;
  onChange?: (value: CustomFieldValue) => void;
  onUpload?: (active: boolean) => void;
  required?: boolean;
  preview?: boolean;
}) {
  const id = useId();
  const { t } = useLocale();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<string>();
  const rules = field.config.validation;
  const display = field.config.display;
  const selected = Array.isArray(value) ? value : [];
  const options = fieldOptions(field).filter((option) => option.active !== false || selected.includes(option.value) || value === option.value);
  const stringValue = typeof value === 'string' ? value : '';
  const formats = (rules?.allowedFormats as string[] | undefined) ?? ['JPEG', 'PNG', 'WEBP'];
  const imageLimit = Number(rules?.maxImages ?? 5);
  const imageSize = Number(rules?.maxFileSizeMb ?? 10);
  const placeholder = typeof display?.placeholder === 'string' ? display.placeholder : undefined;

  async function upload(files: FileList) {
    if (!fieldId || !onChange || progress !== undefined || files.length === 0) return;
    if (selected.length + files.length > imageLimit) {
      setError('Tối đa ' + imageLimit + ' ảnh.');
      return;
    }
    const accepted = formats.map((format) => 'image/' + format.toLowerCase());
    if (Array.from(files).some((file) => !accepted.includes(file.type) || file.size > imageSize * 1024 * 1024)) {
      setError('Ảnh phải đúng định dạng và không vượt quá ' + imageSize + ' MB.');
      return;
    }
    setError(undefined);
    setProgress(0);
    onUpload?.(true);
    const uploaded = [...selected];
    try {
      for (const file of Array.from(files)) {
        uploaded.push(await customFieldRepository.upload(fieldId, file, setProgress));
        onChange(uploaded.slice());
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Không tải được ảnh.');
    } finally {
      setProgress(undefined);
      onUpload?.(false);
    }
  }

  function toggle(option: string) {
    onChange?.(selected.includes(option) ? selected.filter((item) => item !== option) : [...selected, option]);
  }

  const label = field.label + (required ? ' *' : '');
  if (!onChange) {
    return (
      <div className="min-w-0 space-y-1">
        <dt className="text-xs font-medium text-slate-600">{field.label}</dt>
        <dd className="whitespace-pre-wrap break-words text-sm text-slate-900">
          {field.field_type === 'IMAGE' && selected.length ? <FieldImages urls={selected} label={field.label} /> : formatFieldValue(field, value)}
        </dd>
      </div>
    );
  }

  let control;
  if (field.field_type === 'IMAGE') {
    control = <>
      <FieldImages urls={selected} label={field.label} onRemove={progress === undefined ? toggle : undefined} />
      <input id={id} type="file" className={inputClass} multiple={imageLimit > 1} disabled={preview || progress !== undefined || selected.length >= imageLimit}
        accept={formats.map((format) => 'image/' + format.toLowerCase()).join(',')}
        onChange={(event) => { if (event.target.files) void upload(event.target.files); event.target.value = ''; }} />
      {progress !== undefined && <progress max={100} value={progress} aria-label={t('Đang tải ảnh')} className="w-full" />}
      <p className="text-xs text-slate-600">{formats.join(', ')} · {imageSize} MB · {imageLimit} ảnh</p>
    </>;
  } else if (field.display_type === 'CHECKBOX_GROUP') {
    control = <div role="group" aria-labelledby={id + '-label'} className="flex flex-wrap gap-3">
      {options.map((option) => <label key={option.value} className="flex items-center gap-2">
        <input type="checkbox" checked={selected.includes(option.value)} disabled={option.active === false && !selected.includes(option.value)} onChange={() => toggle(option.value)} />{option.label}
      </label>)}
    </div>;
  } else if (field.display_type === 'MULTI_DROPDOWN') {
    control = <DropdownMenu>
      <DropdownMenuTrigger asChild><Button id={id} type="button" variant="outline" className="w-full justify-start">
        <span className="truncate">{selected.length ? formatFieldValue(field, selected) : placeholder || t('Chọn giá trị')}</span>
      </Button></DropdownMenuTrigger>
      <DropdownMenuContent className="z-[10050] max-h-64 overflow-y-auto">
        {options.map((option) => <CheckboxItem key={option.value} checked={selected.includes(option.value)}
          className="relative cursor-pointer rounded px-8 py-2 text-sm outline-none focus:bg-slate-100 data-[disabled]:opacity-50"
          disabled={option.active === false && !selected.includes(option.value)} onSelect={(event) => event.preventDefault()} onCheckedChange={() => toggle(option.value)}
        ><ItemIndicator className="absolute left-3"><Check size={14} /></ItemIndicator>{option.label}</CheckboxItem>)}
      </DropdownMenuContent>
    </DropdownMenu>;
  } else if (field.display_type === 'RADIO') {
    const choices = field.field_type === 'BOOLEAN'
      ? [{ value: 'true', label: String(display?.trueLabel ?? 'Có') }, { value: 'false', label: String(display?.falseLabel ?? 'Không') }]
      : options;
    control = <div role="group" aria-labelledby={id + '-label'} className="flex flex-wrap gap-3">
      {choices.map((option) => <label key={option.value} className="flex items-center gap-2">
        <input type="radio" name={id} checked={value != null && String(value) === option.value}
          disabled={'active' in option && option.active === false}
          onChange={() => onChange(field.field_type === 'BOOLEAN' ? option.value === 'true' : option.value)} />{option.label}
      </label>)}
    </div>;
  } else if (field.display_type === 'DROPDOWN') {
    control = <CustomSelect id={id} aria-label={field.label} value={stringValue} onValueChange={(next) => onChange(next || null)}
      options={[{ value: '', label: placeholder || t('Chọn giá trị') }, ...options.map((option) => ({ ...option, disabled: option.active === false }))]} />;
  } else if (field.field_type === 'BOOLEAN') {
    control = <label className="flex min-h-10 items-center gap-2">
      <input id={id} type="checkbox" role={field.display_type === 'SWITCH' ? 'switch' : undefined}
        checked={value === true} onChange={(event) => onChange(event.target.checked)} />
      {value == null ? t('Chưa đặt') : formatFieldValue(field, value)}
      {value == null && <button type="button" className="ml-2 text-blue-700 underline" onClick={() => onChange(false)}>
        {formatFieldValue(field, false)}
      </button>}
    </label>;
  } else if (field.display_type === 'TEXTAREA') {
    control = <textarea id={id} className={inputClass} value={stringValue} rows={Number(display?.rows ?? 3)} placeholder={placeholder}
      maxLength={Number(rules?.maxLength ?? 10000)} onChange={(event) => onChange(event.target.value || null)} />;
  } else if (field.field_type === 'NUMBER') {
    const slider = field.display_type === 'SLIDER';
    control = <div className="flex items-center gap-2">
      <input id={id} type={slider ? 'range' : 'number'} className={inputClass} min={slider ? Number(rules?.min ?? 0) : undefined}
        max={slider ? Number(rules?.max ?? 100) : undefined} step={slider ? String(rules?.step ?? 1) : 'any'}
        value={typeof value === 'number' ? value : slider ? Number(rules?.min ?? 0) : ''} placeholder={placeholder}
        onChange={(event) => onChange(event.target.value === '' ? null : event.target.valueAsNumber)} />
      {(slider || display?.unit) && <span className="shrink-0">{slider && typeof value === 'number' ? formatFieldValue(field, value) : display?.unit}</span>}
    </div>;
  } else {
    const types = { DATE: 'date', TIME: 'time', DATETIME: 'datetime-local' } as const;
    const type = field.field_type in types ? types[field.field_type as keyof typeof types] : 'text';
    control = <input id={id} type={type} className={inputClass} value={type === 'datetime-local' ? stringValue.slice(0, 16) : stringValue}
      placeholder={placeholder} maxLength={type === 'text' ? Number(rules?.maxLength ?? 10000) : undefined}
      onChange={(event) => onChange(event.target.value || null)} />;
  }

  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <label id={id + '-label'} htmlFor={id} className="break-words font-medium text-slate-900">{label}</label>
      {field.description && <p className="break-words text-xs text-slate-600">{field.description}</p>}
      {control}
      {!preview && !field.required && value != null && field.field_type !== 'IMAGE' && progress === undefined
        && <button type="button" className="w-fit text-xs text-slate-600 underline" onClick={() => onChange(null)}>
          {t('Xóa giá trị')}
        </button>}
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    </div>
  );
}
