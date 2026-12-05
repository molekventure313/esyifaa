// SOA COD NinjaVan (Excel harian dari Finance NV) → baris bersih dalam SEN. Tulen: tiada import
// (diuji: node --test src/lib/ninjavan/soa-parse.test.mjs). Port dari parser MvFlip (_shared/nv-soa.ts).
//
// Tahan perubahan format: nama kolum dipadan longgar (huruf besar/kecil, space, tanda baca, nama alternatif),
// hanya Tracking ID + COD Amount + Full Net yang wajib. Kolum lain yang hilang diteka dengan selamat dan
// dilapor sebagai amaran (disimpan dalam log import, dipapar di Pos & COD → Sejarah), bukan menolak fail.

/** Nama kolum yang diterima. Yang pertama = nama rasmi semasa (untuk mesej). */
const ALIASES = {
  tracking: ['Tracking ID', 'Tracking Number', 'Tracking No', 'Tracking', 'TID', 'AWB'],
  type: ['Type', 'Order Type', 'Transaction Type', 'Txn Type', 'Status', 'Order Status', 'Granular Status', 'Order Granular Status'],
  cod: ['COD Amount', 'COD Amt', 'COD Value', 'COD', 'COD Collected', 'COD Collected Amount', 'Converted COD Value', 'Original COD Value'],
  codFee: ['COD Fee', 'COD Fees', 'COD Charge', 'COD Handling Fee'],
  delivery: ['Gross Delivery Fee', 'Delivery Fee', 'Gross Shipping Fee', 'Shipping Fee', 'Delivery Fees'],
  sst: ['SST', 'Tax', 'Service Tax', 'GST'],
  net: ['Amount owing to/(from) shipper (Full Net)', 'Full Net', 'Net Amount', 'Amount owing to shipper', 'Net Payable'],
  batchId: ['Batch ID', 'Batch No', 'Batch Number', 'Remittance ID', 'Payment Batch ID'],
  batchDate: ['Batch Date', 'Remittance Date', 'Payment Date', 'Transfer Date'],
  completed: ['Order Completion Date', 'Completion Date', 'Completed Date', 'Delivery Date', 'Delivered Date'],
  name: ['To Name', 'Customer Name', 'Receiver Name', 'Recipient Name', 'Consignee Name'],
};
/** Padanan "mengandungi" bila nama tepat tiada (cth "Amount owing to/(from) shipper (Full Net) RM"). */
const CONTAINS = {
  tracking: ['trackingid', 'trackingnumber'],
  net: ['fullnet', 'amountowing'],
  cod: ['codamount', 'convertedcodvalue'],
  codFee: ['codfee'],
  delivery: ['deliveryfee', 'shippingfee'],
  batchId: ['batchid'],
  batchDate: ['batchdate'],
  completed: ['completiondate'],
};
const REQUIRED = ['tracking', 'cod', 'net'];
const OPTIONAL_WARN = ['type', 'codFee', 'delivery', 'sst', 'batchId', 'batchDate'];

const key = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Nilai wang → sen. "(2.00)" = negatif, "RM" dibuang. */
export function sen(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : 0;
  let s = String(v).trim();
  const paren = /^\(.*\)$/.test(s);
  s = s.replace(/[^0-9.\-]/g, '');
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return 0;
  return Math.round((paren ? -Math.abs(n) : n) * 100);
}

/** Tarikh → 'YYYY-MM-DD': YYYYMMDD, YYYY-MM-DD, DD/MM/YYYY, nombor siri Excel. */
export function ymd(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

function typeOf(v) {
  const t = key(v);
  if (!t) return null;
  if (['completed', 'complete', 'delivered', 'success', 'successful', 'codcollected'].includes(t)) return 'completed';
  if (t.startsWith('return') || t.startsWith('rts') || t.includes('returntosender') || t.includes('returnedtosender')) return 'returned';
  return 'other';
}

function locate(header) {
  const h = header.map(key);
  const out = {};
  const used = new Set();
  for (const f of Object.keys(ALIASES)) {
    for (const a of ALIASES[f]) {
      const i = h.findIndex((x, j) => x === key(a) && !used.has(j));
      if (i >= 0) { out[f] = i; used.add(i); break; }
    }
  }
  for (const f of Object.keys(CONTAINS)) {
    if (out[f] !== undefined) continue;
    const i = h.findIndex((x, j) => !used.has(j) && CONTAINS[f].some(c => x.includes(c)));
    if (i >= 0) { out[f] = i; used.add(i); }
  }
  return out;
}

/**
 * Baris mentah sheet (sheet_to_json header:1) → { rows, warnings, headers }. Throw hanya jika kolum wajib tiada.
 * row: { row_no, tracking, type: 'completed'|'returned'|'other', type_raw, name, cod_sen, cod_fee_sen, delivery_fee_sen,
 *        sst_sen, net_sen, batch_id, batch_date, completed_on }
 */
export function parseSoa(rows) {
  let hi = -1;
  let col = {};
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    if (!Array.isArray(rows[i])) continue;
    const c = locate(rows[i]);
    if (c.tracking !== undefined) { hi = i; col = c; break; }
  }
  for (const f of REQUIRED) if (col[f] === undefined) throw new Error(`Fail bukan SOA Ninja Van: kolum "${ALIASES[f][0]}" tiada`);

  const warnings = [];
  const missing = OPTIONAL_WARN.filter(f => col[f] === undefined);
  if (missing.includes('type')) warnings.push('Kolum "Type" tiada — COD > 0 dianggap Completed; baris COD 0 perlu semak manual');
  const feeMissing = missing.filter(f => f === 'codFee' || f === 'delivery' || f === 'sst');
  if (feeMissing.length) warnings.push(`Kolum ${feeMissing.map(f => `"${ALIASES[f][0]}"`).join(', ')} tiada — baki caj (COD − Full Net) dikira sebagai caj pos`);
  if (missing.includes('batchId')) warnings.push('Kolum "Batch ID" tiada — parcel tidak dikumpul ikut batch');
  if (missing.includes('batchDate')) warnings.push('Kolum "Batch Date" tiada — tarikh terima ikut tarikh selesai order / hari import');

  const at = (r, f) => (col[f] === undefined ? null : r[col[f]]);
  const out = [];
  const unknownTypes = new Set();
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!Array.isArray(r)) continue;
    const tracking = String(at(r, 'tracking') ?? '').trim().toUpperCase();
    if (!tracking || key(tracking) === key(ALIASES.tracking[0])) continue; // baris jumlah / header berulang
    const cod_sen = sen(at(r, 'cod'));
    const net_sen = sen(at(r, 'net'));
    const cod_fee_sen = sen(at(r, 'codFee'));
    const sst_sen = sen(at(r, 'sst'));
    // Kolum caj pos hilang → baki supaya komponen tetap berjumlah Full Net
    const delivery_fee_sen = col.delivery !== undefined ? sen(at(r, 'delivery')) : net_sen - cod_sen - cod_fee_sen - sst_sen;

    const type_raw = col.type !== undefined ? String(at(r, 'type') ?? '').trim() || null : null;
    let type = col.type !== undefined ? typeOf(type_raw) : null;
    if (type === 'other') unknownTypes.add(type_raw);
    if (type === null) type = cod_sen > 0 ? 'completed' : 'other';

    const batch = String(at(r, 'batchId') ?? '').trim();
    out.push({
      row_no: i + 1, tracking, type, type_raw,
      name: String(at(r, 'name') ?? '').trim() || null,
      cod_sen, cod_fee_sen, delivery_fee_sen, sst_sen, net_sen,
      batch_id: batch || null,
      batch_date: ymd(at(r, 'batchDate')),
      completed_on: ymd(at(r, 'completed')),
    });
  }
  if (unknownTypes.size) warnings.push(`Jenis baris tidak dikenali: ${[...unknownTypes].slice(0, 5).join(', ')} — tidak diproses, semak manual`);
  return { rows: out, warnings, headers: rows[hi].map(c => String(c ?? '').trim()) };
}

/**
 * Baris berulang dalam SATU fail SOA (input: baris remit.js — tracking_number, type, amount, fee, delivery_fee, sst, net).
 *  - baris sama tepat (semua nilai sama) → kira sekali
 *  - baris berbeza untuk tracking sama (cth Completed + caj Return) → semua disimpan supaya caj tak hilang
 *  - baris KUTIPAN COD kedua bagi tracking sama → ditanda `extra: true` (jangan kredit COD dua kali → Perlu semak)
 * Baris COD 0 (caj sahaja) tak pernah `extra`.
 */
export function dedupeSoaLines(lines) {
  const exact = new Set(), codSeen = new Set(), out = [];
  for (const l of lines || []) {
    const k = [l.tracking_number, l.type ?? '', l.amount ?? '', l.fee ?? '', l.delivery_fee ?? '', l.sst ?? '', l.net ?? ''].join('|');
    if (exact.has(k)) continue;
    exact.add(k);
    const isCod = !(l.amount !== null && l.amount !== undefined && Number(l.amount) === 0);
    if (isCod && codSeen.has(l.tracking_number)) { out.push({ ...l, extra: true }); continue; }
    if (isCod) codSeen.add(l.tracking_number);
    out.push(l);
  }
  return out;
}
