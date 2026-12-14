import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { exportOrderCsvErrors, orderImportIssue, parseOrderCsv } from '../src/application/order-import-csv.ts';

const headers = 'externalOrderCode,recipientName,recipientPhone,deliveryAddress,deliveryLat,deliveryLng,timeWindowStart,timeWindowEnd,weightKg,notes,serviceDurationMinutes';
const example = 'DEMO-001,Nguyễn Văn A,0900000000,"225 đường 3/2, TP. Hồ Chí Minh",,,2026-11-16T08:00:00+07:00,2026-11-16T12:00:00+07:00,1.5,Hàng mẫu,8';

test('imports the published template with an optional recipient email', async () => {
  const csv = await readFile(new URL('../public/templates/order-import.csv', import.meta.url), 'utf8');
  assert.equal(csv.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0],
    'externalOrderCode,recipientName,recipientPhone,recipientEmail,deliveryAddress,weightKg');
  const { rows, errors } = parseOrderCsv(csv);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.match(rows[0].recipientPhone, /^0\d{9}$/);
  assert.equal(rows[0].recipientEmail, 'nguoinhan@example.com');
  assert.ok(rows[0].deliveryAddress);
  assert.ok(rows[0].weightKg > 0);
});

test('maps supported email headers and keeps email optional', () => {
  for (const header of ['recipientEmail', 'email', 'recipient_email']) {
    const source = [`${headers},${header}`, `${example}, recipient@example.com `, `${example},`].join('\n');
    const { rows, errors } = parseOrderCsv(source);
    assert.deepEqual(errors, []);
    assert.deepEqual(rows.map(({ recipientEmail }) => recipientEmail), ['recipient@example.com', undefined]);
  }
  assert.throws(() => parseOrderCsv(`${headers},email,recipientEmail\n${example},,`), /Tên cột CSV chưa đúng/);
});

test('reads the supported columns, preserving leading zeroes and an unresolved address', () => {
  const { rows, errors } = parseOrderCsv('\uFEFF' + headers + '\n' + example);
  assert.deepEqual(errors, []);
  assert.equal(rows[0].recipientPhone, '0900000000');
  assert.equal(rows[0].deliveryAddress, '225 đường 3/2, TP. Hồ Chí Minh');
  assert.equal(rows[0].deliveryLat, null);
});

test('preserves quoted newlines and reports a bad date on the physical CSV line', () => {
  const multiline = example.replace('Hàng mẫu', '"Hàng ""mẫu""\r\nGiao tận nơi"');
  const invalid = example.replace('2026-11-16T08:00', '2026-02-30T08:00');
  const { rows, errors } = parseOrderCsv([headers, multiline, invalid].join('\r\n'));
  assert.equal(rows[0].notes, 'Hàng "mẫu"\r\nGiao tận nơi');
  assert.equal(errors[0].line, 4);
  assert.match(errors[0].message, /^timeWindowStart: .*lệch cột/);
});

test('reports a shifted date, a missing weight and an extra CSV field on their own rows', () => {
  const shifted = 'DEMO-003,Người nhận,0900000000,Lý Chính Thắng,,,,2,,6,';
  const missingWeight = 'DEMO-004,Người nhận,0900000000,Đường Lê Bình,,,,,,Ghi chú,7';
  const { rows, errors } = parseOrderCsv([headers, example, shifted, missingWeight, `${example},thừa`].join('\n'));
  assert.deepEqual(rows.map((row) => row.externalOrderCode), ['DEMO-001']);
  assert.deepEqual(errors.map((row) => [row.line, row.status]), [[3, 'INVALID'], [4, 'INVALID'], [5, 'INVALID']]);
  assert.match(errors[0].message, /^timeWindowEnd: .*lệch cột/);
  assert.match(errors[1].message, /^weightKg: .*để trống/);
  assert.match(errors[2].message, /Số cột.*lệch cột/);
});

test('exports only requested lines and reimports their corrected values and source metadata', async () => {
  const broken = example.replace('DEMO-001', 'DEMO-003').replace('2026-11-16T12:00:00+07:00', '2')
    .replace('Hàng mẫu', '"=mẫu, có dấu phẩy"');
  const extra = `${example.replace('DEMO-001', 'DEMO-004')},ô thừa`;
  const source = [headers, example.replace('Hàng mẫu', '"Ghi chú\n2 dòng"'), broken, extra].join('\r\n');
  const file = new File([source], 'orders.csv');
  const { errors } = parseOrderCsv(source);
  const report = await exportOrderCsvErrors(file, errors.map(({ line, message }) => orderImportIssue(line, message)));
  const text = await report.text();
  assert.match(text, /^originalLine,errorColumn,errorReason,externalOrderCode,/);
  assert.match(text, /\r\n4,timeWindowEnd,.*DEMO-003/);
  assert.match(text, /\r\n5,,.*DEMO-004.*ô thừa/);
  assert.match(text, /"'=mẫu, có dấu phẩy"/);
  assert.doesNotMatch(text, /DEMO-001/);
  assert.deepEqual(parseOrderCsv(text).errors.map(({ externalOrderCode }) => externalOrderCode), ['DEMO-003', 'DEMO-004']);

  const retryFile = new File([text], 'orders-dong-loi.csv');
  const retryReport = await exportOrderCsvErrors(retryFile, [orderImportIssue(2, 'timeWindowEnd: Vẫn sai giờ.')]);
  assert.match(await retryReport.text(), /\r\n4,timeWindowEnd,Vẫn sai giờ\.,DEMO-003/);

  const retry = parseOrderCsv(text.replace(',,,2026-11-16T08:00:00+07:00,2,',
    ',,,2026-11-16T08:00:00+07:00,2026-11-16T12:00:00+07:00,').replace(',ô thừa', ''));
  assert.deepEqual(retry.errors, []);
  assert.deepEqual(retry.rows.map(({ externalOrderCode }) => externalOrderCode), ['DEMO-003', 'DEMO-004']);
  assert.equal(retry.rows[0].recipientPhone, '0900000000');
  assert.equal(retry.rows[0].notes, '=mẫu, có dấu phẩy');
});
