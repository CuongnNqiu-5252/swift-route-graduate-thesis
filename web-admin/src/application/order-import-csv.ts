import type { OrderPriority } from '@/domain/entities/order.entity';
import type { ImportResult, ImportRow } from '@/infrastructure/repositories/order-import.repository';

import { CSV_MAX_BYTES } from './order-import-limits.mjs';

export async function readOrderCsv(file: File) {
  return { name: file.name, file, ...parseOrderCsv(await readCsvText(file)) };
}

async function readCsvText(file: File) {
  if (file.size > CSV_MAX_BYTES) throw new Error('File CSV vượt quá 512 KB.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error('Lưu file CSV bằng mã hóa UTF-8 rồi thử lại.');
  }
}

const required = ['externalOrderCode', 'recipientName', 'recipientPhone', 'weightKg'];
const columns = [...required, 'recipientEmail', 'timeWindowStart', 'timeWindowEnd', 'deliveryAddress', 'deliveryLat', 'deliveryLng', 'notes', 'priority', 'serviceDurationMinutes'];
const correctionColumns = ['originalLine', 'errorColumn', 'errorReason'];
const invalidDate = 'Nhập ngày giờ theo mẫu 2026-01-15T08:00:00+07:00. Kiểm tra xem dữ liệu có bị lệch cột.';

export interface OrderImportIssue {
  line: number;
  column: string;
  message: string;
}

export function orderImportIssue(line: number, message = ''): OrderImportIssue {
  const separator = message.indexOf(': ');
  const heading = separator === -1 ? message : message.slice(0, separator);
  if (!columns.includes(heading)) return { line, column: '', message };
  return { line, column: heading, message: separator === -1 ? '' : message.slice(separator + 2) };
}

function needsCsvEscape(value: string) {
  return /^0\d+$/.test(value)
    || (/^[=+\-@'＝＋－＠\t\r\n]/u.test(value) && !/^[+-]?\d+(?:\.\d+)?$/.test(value));
}

function decodeCorrectionValue(value: string, isCorrectionFile: boolean) {
  return isCorrectionFile && value.startsWith("'") && needsCsvEscape(value.slice(1)) ? value.slice(1) : value;
}

function quoteCorrectionCell(value: string) {
  const text = needsCsvEscape(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function records(csv: string) {
  const input = csv.replace(/^\uFEFF/, '');
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r|$)/y;
  const output: { line: number; cells: string[] }[] = [];
  let line = 1;
  let startLine = line;
  let cells: string[] = [];
  let cursor = 0;
  while (cursor < input.length) {
    field.lastIndex = cursor;
    const match = field.exec(input);
    if (!match || !match[0].length) throw new Error('CSV có dấu ngoặc kép sai định dạng.');
    cursor = field.lastIndex;
    cells.push((match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2]).trim());
    line += (match[0].match(/\r\n|\r|\n/g) ?? []).length;
    if (match[3] === ',' && cursor < input.length) continue;
    if (match[3] === ',') cells.push('');
    if (cells.some(Boolean)) output.push({ line: startLine, cells });
    if (output.length > 201) throw new Error('Mỗi file chỉ được chứa tối đa 200 dòng vận đơn.');
    startLine = line;
    cells = [];
  }
  return output;
}

export function parseOrderCsv(csv: string) {
  const [header, ...data] = records(csv);
  if (!header || !data.length) throw new Error('File CSV không có dòng vận đơn.');
  const names = header.cells.map((name) => (
    name === 'email' || name === 'recipient_email' ? 'recipientEmail' : name
  ));
  const isCorrectionFile = correctionColumns.every((name) => names.includes(name));
  if (new Set(names).size !== names.length || required.some((name) => !names.includes(name))
      || names.some((name) => !columns.includes(name) && !(isCorrectionFile && correctionColumns.includes(name)))) {
    throw new Error('Tên cột CSV chưa đúng. Tải file mẫu để xem các cột hỗ trợ.');
  }
  const rows: ImportRow[] = [];
  const errors: ImportResult[] = [];
  for (const { line, cells } of data) {
    const value = (name: string) => decodeCorrectionValue(cells[names.indexOf(name)] ?? '', isCorrectionFile);
    const externalOrderCode = value('externalOrderCode');
    const number = (name: string) => {
      const raw = value(name);
      if (!raw) return null;
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) {
        throw new Error(`${name}: Phải là số hợp lệ.`);
      }
      return Number(raw);
    };
    const time = (name: string) => {
      const raw = value(name);
      if (!raw) return null;
      const validShape = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-8]):[0-5]\d)$/.test(raw);
      const day = new Date(raw.slice(0, 10));
      if (!validShape || !Number.isFinite(Date.parse(raw)) || !Number.isFinite(day.valueOf())
          || day.toISOString().slice(0, 10) !== raw.slice(0, 10)) throw new Error(`${name}: ${invalidDate}`);
      return raw;
    };
    try {
      if (cells.length !== names.length) {
        throw new Error('Số cột không khớp với dòng tiêu đề. Kiểm tra dấu phẩy thừa hoặc dữ liệu bị lệch cột.');
      }
      const timeWindowStart = time('timeWindowStart');
      const timeWindowEnd = time('timeWindowEnd');
      if ((timeWindowStart === null) !== (timeWindowEnd === null)) {
        const missingTime = timeWindowStart === null ? 'timeWindowStart' : 'timeWindowEnd';
        throw new Error(`${missingTime}: Nhập đủ hai mốc giờ hẹn hoặc để trống cả hai.`);
      }
      if (timeWindowStart && timeWindowEnd && Date.parse(timeWindowEnd) <= Date.parse(timeWindowStart)) {
        throw new Error('timeWindowEnd: Giờ kết thúc phải sau giờ bắt đầu.');
      }
      const missing = required.find((name) => !value(name));
      if (missing) throw new Error(`${missing}: Không được để trống.`);
      const weightKg = number('weightKg');
      if (weightKg !== null && weightKg <= 0) throw new Error('weightKg: Khối lượng phải lớn hơn 0.');
      const serviceDurationMinutes = number('serviceDurationMinutes');
      if (serviceDurationMinutes !== null
          && (!Number.isInteger(serviceDurationMinutes) || serviceDurationMinutes < 0 || serviceDurationMinutes > 2147483647)) {
        throw new Error('serviceDurationMinutes: Phải là số nguyên không âm và không vượt quá 2147483647.');
      }
      const deliveryLat = number('deliveryLat');
      const deliveryLng = number('deliveryLng');
      const validPoint = deliveryLat !== null && deliveryLng !== null
        && Math.abs(deliveryLat) <= 90 && Math.abs(deliveryLng) <= 180;
      const rawPriority = value('priority').toUpperCase();
      let priority: OrderPriority = 'NORMAL';
      if (rawPriority) {
        if (rawPriority === 'NORMAL' || rawPriority === 'BÌNH THƯỜNG' || rawPriority === 'BINH THUONG') {
          priority = 'NORMAL';
        } else if (rawPriority === 'HIGH' || rawPriority === 'CAO' || rawPriority === 'ƯU TIÊN CAO' || rawPriority === 'UU TIEN CAO') {
          priority = 'HIGH';
        } else if (rawPriority === 'URGENT' || rawPriority === 'KHẨN CẤP' || rawPriority === 'KHAN CAP' || rawPriority === 'KHẨN' || rawPriority === 'KHAN') {
          priority = 'URGENT';
        } else {
          throw new Error('priority: Chọn NORMAL, HIGH hoặc URGENT.');
        }
      }
      rows.push({
        line, externalOrderCode, recipientName: value('recipientName'), recipientPhone: value('recipientPhone'),
        recipientEmail: value('recipientEmail') || undefined,
        deliveryAddress: value('deliveryAddress'), deliveryLat: validPoint ? deliveryLat : null,
        deliveryLng: validPoint ? deliveryLng : null, timeWindowStart,
        timeWindowEnd, weightKg,
        notes: value('notes'), priority, serviceDurationMinutes,
      });
    } catch (error) {
      errors.push({ line, externalOrderCode, status: 'INVALID', message: (error as Error).message });
    }
  }
  return { rows, errors };
}

export async function exportOrderCsvErrors(file: File, issues: OrderImportIssue[]) {
  const [header, ...data] = records(await readCsvText(file));
  if (!header) throw new Error('File CSV không có dòng vận đơn.');
  const sourceLineIndex = header.cells.indexOf('originalLine');
  const wasCorrectionFile = correctionColumns.every((name) => header.cells.includes(name));
  const keepColumn = (_: string, index: number) => !wasCorrectionFile || !correctionColumns.includes(header.cells[index]);
  const byLine = new Map(issues.map((issue) => [issue.line, issue]));
  const report = [[...correctionColumns, ...header.cells.filter(keepColumn)]];
  for (const { line, cells } of data) {
    const issue = byLine.get(line);
    if (!issue) continue;
    const originalLine = wasCorrectionFile ? cells[sourceLineIndex] : '';
    report.push([
      /^\d+$/.test(originalLine) ? originalLine : String(line),
      issue.column,
      issue.message,
      ...cells.filter(keepColumn).map((cell) => decodeCorrectionValue(cell, wasCorrectionFile)),
    ]);
  }
  const text = report.map((row) => row.map(quoteCorrectionCell).join(',')).join('\r\n');
  return new Blob(['\uFEFF', text, '\r\n'], { type: 'text/csv;charset=utf-8' });
}
