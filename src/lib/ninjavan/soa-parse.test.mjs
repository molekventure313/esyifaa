// node --test src/lib/ninjavan/soa-parse.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSoa, sen, ymd } from './soa-parse.js';

const H = ['Global Shipper ID', 'Shipper Name', 'Tracking ID', 'Order Creation Date', 'Order Completion Date', 'Order Pickup Date', 'COD Amount', 'COD Fee', 'Gross Delivery Fee', 'SST', 'Total With Tax', 'Amount owing to/(from) shipper (Full Net)', 'From Name', 'To Name', 'Batch ID', 'Batch Date', 'Order ID', 'Delivery Type', 'L1 Name', 'L2 Name', 'L3 Name', 'NV Measured Weight', 'From City', 'To Address', 'To Billing Zone', 'First Mile Type', 'Type'];
const row = (t, cod, net, type) =>
  [1, 'MOLEK VENTURE', t, 20261104, 20261119, 20261117, cod, cod ? -2 : 0, -4.5, cod ? -0.39 : -0.27, 0, net, 'Molek', 'X', '2814751318671181', 20261119, 1, 'D', '', '', '', 1, '', '', '', '', type];
const pick = r => { const { row_no, type_raw, name, ...rest } = r; return rest; };

test('maps COD completed row to sen', () => {
  const { rows, warnings } = parseSoa([H, row('NVMYMOVEN031126028', 44, 37.11, 'Completed')]);
  assert.deepEqual(pick(rows[0]), { tracking: 'NVMYMOVEN031126028', type: 'completed', cod_sen: 4400, cod_fee_sen: -200, delivery_fee_sen: -450, sst_sen: -39, net_sen: 3711, batch_id: '2814751318671181', batch_date: '2026-11-19', completed_on: '2026-11-19' });
  assert.equal(rows[0].name, 'X');
  assert.equal(rows[0].row_no, 2);
  assert.deepEqual(warnings, []);
});

test('skips total row and maps Returned to Sender', () => {
  const { rows } = parseSoa([['junk'], H, row('NVMYMOVENE1', 0, -4.77, 'Returned to Sender'), [null, null, null, null, null, null, 2160, -72, -247.5, -19.17, -338.67, 1821.33]]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'returned');
  assert.equal(rows[0].net_sen, -477);
});

test('throws on non-SOA file', () => {
  assert.throws(() => parseSoa([['Nama', 'Alamat']]), /bukan SOA/);
});

test('without Type column infers from COD and warns', () => {
  const noType = H.slice(0, -1);
  const { rows, warnings } = parseSoa([noType, row('NVA1', 44, 37.11, 'x').slice(0, -1), row('NVA2', 0, -4.77, 'x').slice(0, -1)]);
  assert.equal(rows[0].type, 'completed');
  assert.equal(rows[1].type, 'other');
  assert.match(warnings.join(' '), /Type/);
});

test('without fee columns puts remaining charges in delivery fee', () => {
  const h = ['Tracking ID', 'COD Amount', 'Amount owing to/(from) shipper (Full Net)', 'Type'];
  const { rows, warnings } = parseSoa([h, ['NVA1', 44, 37.11, 'Completed']]);
  assert.equal(rows[0].delivery_fee_sen, -689);
  assert.equal(rows[0].cod_fee_sen + rows[0].sst_sen + rows[0].delivery_fee_sen + rows[0].cod_sen, rows[0].net_sen);
  assert.match(warnings.join(' '), /COD Fee/);
  assert.match(warnings.join(' '), /Batch Date/);
  assert.equal(rows[0].batch_date, null);
});

test('matches renamed / respaced headers, (x) negatives, RM, DD/MM/YYYY', () => {
  const h = ['tracking  id', 'COD AMOUNT (RM)', 'Full Net (RM)', 'Order Type', 'COD Fee', 'Delivery Fee', 'Tax', 'Batch No', 'Remittance Date'];
  const { rows } = parseSoa([h, ['nva1', 'RM44.00', '37.11', 'Delivered', '(2.00)', -4.5, -0.39, 'B1', '30/11/2026']]);
  assert.deepEqual(pick(rows[0]), { tracking: 'NVA1', type: 'completed', cod_sen: 4400, cod_fee_sen: -200, delivery_fee_sen: -450, sst_sen: -39, net_sen: 3711, batch_id: 'B1', batch_date: '2026-11-30', completed_on: null });
});

test('still rejects file without COD / Full Net', () => {
  assert.throws(() => parseSoa([['Tracking ID', 'COD Amount']]), /Full Net/);
});

test('unknown Type value becomes other with warning', () => {
  const { rows, warnings } = parseSoa([H, row('NVA1', 44, 37.11, 'Adjustment')]);
  assert.equal(rows[0].type, 'other');
  assert.equal(rows[0].type_raw, 'Adjustment');
  assert.match(warnings.join(' '), /Adjustment/);
});

test('date formats: YYYYMMDD, ISO, DD/MM/YYYY, Excel serial', () => {
  assert.equal(ymd(20261130), '2026-11-30');
  assert.equal(ymd('2026-11-30'), '2026-11-30');
  assert.equal(ymd('1/12/2026'), '2026-12-01');
  assert.equal(ymd(46356), '2026-11-30');
  assert.equal(ymd(''), null);
});

test('money: parentheses negative, RM stripped, blanks 0', () => {
  assert.equal(sen('(4.50)'), -450);
  assert.equal(sen('RM 1,234.56'), 123456);
  assert.equal(sen(''), 0);
  assert.equal(sen(null), 0);
  assert.equal(sen('-'), 0);
});

test('format SOA 30/11: Converted COD Value + Order Granular Status + Delivery Fee', () => {
  const h = ['Global Shipper ID', 'Shipper Name', 'Tracking ID', 'Create Time', 'Delivery Date', 'Create Time', 'Converted COD Value',
    'COD Fee', 'Delivery Fee', 'SST', 'Total With Tax', 'Amount owing to/(from) shipper (Full Net)', 'From City', 'Customer Name',
    'Batch ID', 'Delivery Date', 'Order ID', 'Delivery Type Name', 'L1 Name', 'Destination Hub', 'L3 Name', 'Billing Weight',
    'From City', 'To Address', 'To Billing Zone', 'Service Level', 'Order Granular Status', 'Service Type', 'Original COD Value',
    'COD FX', 'Converted COD Value', 'Segment'];
  const r = new Array(h.length).fill('');
  Object.assign(r, { 2: 'NVA1', 4: 20261128, 6: 44, 7: -2, 8: -4.5, 9: -0.39, 11: 37.11, 13: 'Ali', 14: 'B9', 26: 'Completed', 28: 44, 30: 44 });
  const { rows } = parseSoa([h, r]);
  assert.deepEqual(pick(rows[0]), { tracking: 'NVA1', type: 'completed', cod_sen: 4400, cod_fee_sen: -200, delivery_fee_sen: -450, sst_sen: -39, net_sen: 3711, batch_id: 'B9', batch_date: null, completed_on: '2026-11-28' });
});
