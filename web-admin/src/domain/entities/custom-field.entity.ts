export type CustomFieldType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT' | 'MULTI_SELECT' | 'DATE' | 'TIME' | 'DATETIME' | 'IMAGE';
export type CustomFieldValue = string | number | boolean | string[] | null;
export type CustomFieldValues = Record<string, CustomFieldValue>;

export interface FieldOption {
  value: string;
  label: string;
  active?: boolean;
}

export interface CustomFieldConfig {
  validation?: Record<string, number | string | string[] | FieldOption[]>;
  display?: Record<string, string | number>;
  defaultValue?: CustomFieldValue;
}

export interface CustomFieldDraft {
  field_key: string;
  label: string;
  description: string | null;
  field_type: CustomFieldType;
  display_type: string;
  required: boolean;
  active: boolean;
  config: CustomFieldConfig;
  version?: number;
}

export interface CustomField extends CustomFieldDraft {
  id: string;
  version: number;
  sort_order: number;
}

export interface CustomFieldMetadata {
  type: CustomFieldType;
  displays: string[];
  validation: string[];
  display: string[];
}

export function fieldOptions(field: CustomFieldDraft): FieldOption[] {
  return (field.config.validation?.options ?? []) as FieldOption[];
}

export function fieldVariable(field: CustomField): string {
  return 'CUSTOM_FIELD_' + field.id.replaceAll('-', '').toUpperCase();
}

export function formatFieldValue(field: CustomFieldDraft, value: CustomFieldValue | undefined): string {
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) return '—';
  if (typeof value === 'boolean') return String(field.config.display?.[value ? 'trueLabel' : 'falseLabel'] ?? (value ? 'Có' : 'Không'));
  if (typeof value === 'number') return [value, field.config.display?.unit].filter((part) => part != null).join(' ');
  if (field.field_type === 'DATE' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value.split('-').reverse().join('/');
  }
  if (field.field_type === 'DATETIME' && typeof value === 'string' && value.includes('T')) {
    const [date, time] = value.split('T');
    return time.slice(0, 5) + ' ' + date.split('-').reverse().join('/');
  }
  if (Array.isArray(value)) return value.map((item) => formatFieldValue(field, item)).join(', ');
  return fieldOptions(field).find((option) => option.value === value)?.label ?? value;
}

export function sameFieldValue(left: CustomFieldValue | undefined, right: CustomFieldValue | undefined) {
  if ((left ?? null) === (right ?? null)) return true;
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

export function invalidFieldValue(field: CustomField, value: CustomFieldValue | undefined, previous?: CustomFieldValue): boolean {
  if (value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)) return field.required;
  const rule = field.config.validation;
  switch (field.field_type) {
    case 'TEXT':
      return typeof value !== 'string' || value.length < Number(rule?.minLength ?? 0) || value.length > Number(rule?.maxLength ?? 10000);
    case 'NUMBER': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return true;
      const min = Number(rule?.min ?? -Infinity);
      const max = Number(rule?.max ?? Infinity);
      if (value < min || value > max) return true;
      const step = Number(rule?.step ?? 0);
      const steps = step ? (value - Number(rule?.min ?? 0)) / step : 0;
      const precision = rule?.precision;
      return Math.abs(steps - Math.round(steps)) > 1e-8
        || (typeof precision === 'number' && Number(value.toFixed(precision)) !== value);
    }
    case 'BOOLEAN':
      return typeof value !== 'boolean';
    case 'SELECT':
      return !fieldOptions(field).some((option) => option.active !== false && option.value === value);
    case 'MULTI_SELECT':
      return !Array.isArray(value) || value.length < Number(rule?.minSelections ?? 0) || value.length > Number(rule?.maxSelections ?? 200)
        || value.some((item) => !(Array.isArray(previous) && previous.includes(item))
          && !fieldOptions(field).some((option) => option.active !== false && option.value === item));
    case 'IMAGE':
      return !Array.isArray(value) || value.length < Number(rule?.minImages ?? 0) || value.length > Number(rule?.maxImages ?? 5);
    case 'DATE':
    case 'TIME':
    case 'DATETIME': {
      if (typeof value !== 'string') return true;
      const suffix = field.field_type === 'DATE' ? 'Date' : field.field_type === 'TIME' ? 'Time' : 'DateTime';
      const min = rule?.['min' + suffix];
      const max = rule?.['max' + suffix];
      return (typeof min === 'string' && value < min) || (typeof max === 'string' && value > max);
    }
  }
}
