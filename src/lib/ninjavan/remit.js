// Remittance COD NinjaVan — tanda COD parcel diterima (manual / dari fail laporan NinjaVan).
// Fail laporan COD (email harian NinjaVan → Apps Script → /api/ninjavan/remittance-inbox, atau upload manual)
// dibaca, setiap baris dipadankan dengan ninjavan_shipments ikut nombor tracking:
//   matched       → tracking jumpa, status Delivered, amaun COD sama → ditanda diterima automatik
//   already       → parcel memang dah ditanda diterima
//   mismatch      → amaun dalam fail ≠ amaun COD parcel → Perlu semak
//   not_delivered → parcel belum Delivered dalam sistem (webhook lewat?) → Perlu semak (disemak semula setiap batch baru)
//   unknown       → tracking tiada dalam sistem (cth parcel zaman export CSV) → dipaparkan sahaja
import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { NV_ENV } from './api';
import { parseSoa, ymd } from './soa-parse';

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const OPEN = ['mismatch', 'not_delivered'];
const TRACKING_RE = /\bNV[A-Z0-9]{8,}\b/;

// ─── Tanda / batal COD diterima (dikongsi oleh butang manual & remittance) ────
/**
 * shipments: [{ id, fighter_id, fighter_order_id, tracking_number, cod_amount }]
 * Parcel fighter (akaun NinjaVan HQ): COD diterima HQ → kredit 'cod' (−) dalam lejar fighter; undo → kredit dibuang
 * (jika sudah masuk bil → pelarasan + sebaliknya).
 */
async function syncFighterLedger(db, shipments, { undo, userId }) {
  const errors = [];
  for (const s of shipments.filter(x => x.fighter_id)) {
    const { data: existing } = await db.from('fighter_ledger').select('id, bill_id').eq('shipment_id', s.id).eq('kind', 'cod').maybeSingle();
    if (!undo) {
      if (existing) continue;
      const { error } = await db.from('fighter_ledger').insert({
        fighter_id: s.fighter_id, order_id: s.fighter_order_id, shipment_id: s.id, kind: 'cod', sku: null, qty: 0, cost_price: 0, markup: 0,
        amount: -Number(s.cod_amount), notes: `COD diterima HQ — ${s.tracking_number}`, created_by: userId,
      });
      if (error) errors.push(`${s.tracking_number}: ${error.message}`);
    } else if (existing) {
      if (!existing.bill_id) {
        await db.from('fighter_ledger').delete().eq('id', existing.id);
      } else {
        const { error } = await db.from('fighter_ledger').insert({
          fighter_id: s.fighter_id, order_id: s.fighter_order_id, kind: 'adjust', sku: null, qty: 0, cost_price: 0, markup: 0,
          amount: Number(s.cod_amount), notes: `Batal kredit COD — ${s.tracking_number}`, created_by: userId,
        });
        if (error) errors.push(`${s.tracking_number}: ${error.message}`);
      }
    }
  }
  return errors;
}

/**
 * Tanda COD diterima (atau undo) bagi parcel Delivered ber-COD.
 * opts: { undo, userId, remittanceId, requireDelivered = true, remittedAt (ISO; lalai sekarang — cth Batch Date SOA) }
 */
export async function setCodRemitted(db, ids, { undo = false, userId = null, remittanceId = null, requireDelivered = true, remittedAt = null } = {}) {
  if (!ids.length) return { updated: [], ledgerErrors: [] };
  const now = new Date().toISOString();
  const updated = [];
  for (let i = 0; i < ids.length; i += 200) {
    let q = db.from('ninjavan_shipments')
      .update(undo
        ? { cod_remitted_at: null, cod_remittance_id: null, updated_at: now }
        : { cod_remitted_at: remittedAt || now, ...(remittanceId ? { cod_remittance_id: remittanceId } : {}), updated_at: now })
      .in('id', ids.slice(i, i + 200)).gt('cod_amount', 0);
    if (requireDelivered) q = q.eq('status', 'Delivered');
    if (!undo) q = q.is('cod_remitted_at', null);          // jangan tindih tarikh diterima yang sedia ada
    const { data, error } = await q.select('id, fighter_id, fighter_order_id, tracking_number, cod_amount');
    if (error) throw new Error(error.message);
    updated.push(...(data || []));
  }
  const ledgerErrors = await syncFighterLedger(db, updated, { undo, userId });
  return { updated, ledgerErrors };
}

// ─── Baca fail laporan COD ───────────────────────────────────────────────────
const num = v => {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** 'YYYY-MM-DD' (atau nilai tarikh SOA) → ISO tengah hari waktu Malaysia; null jika tak dikenali */
function dateToIso(v) {
  const d0 = ymd(v);
  if (!d0) return null;
  const d = new Date(`${d0}T12:00:00+08:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Cari baris header & indeks kolum (Tracking ID, nama, amaun COD, caj, tarikh) */
function detectColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const h = rows[r].map(c => String(c ?? '').trim().toLowerCase());
    const tracking = h.findIndex(c => /tracking/.test(c));
    if (tracking < 0) continue;
    const pick = (...res) => { for (const re of res) { const i = h.findIndex(c => re.test(c)); if (i >= 0) return i; } return -1; };
    return {
      headerRow: r,
      tracking,
      amount: pick(/^cod amount/, /converted cod amount/, /original cod amount/, /cod.*(amount|value)/, /collected/, /^amount/),
      fee: pick(/^cod fee/, /cod.*fee/),
      net: pick(/full net/, /owing to/, /net amount/, /^net/),
      name: pick(/^to name/, /customer name/, /receiver name/, /recipient/, /consignee/, /^name/),
      date: pick(/completion date/, /date of delivery/, /delivery date/, /delivered/, /batch date/),
      batchDate: pick(/^batch date/),
      type: pick(/^type$/),
      headers: rows[r].map(c => String(c ?? '').trim()),
    };
  }
  return null;
}

/**
 * Fail Excel/CSV (Buffer) → { lines, columns: { sheet, headers, warnings } }.
 * Utama: parser SOA tahan format (soa-parse.js) — setiap sheet dicuba, yang pertama berjaya diguna.
 * Sandaran: fail bukan SOA (kolum wajib tiada di semua sheet) dibaca cara lama + amaran.
 */
export function parseRemittanceFile(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', raw: false, cellDates: false });
  let firstErr = '';
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: true });
    let parsed;
    try { parsed = parseSoa(rows); } catch (e) { firstErr ||= e.message; continue; }
    const lines = parsed.rows
      .filter(r => r.cod_sen !== 0)                             // tiada kutipan COD (parcel bukan COD / Returned) → tiada apa nak ditanda
      .map(r => ({
        row_no: r.row_no,
        tracking_number: r.tracking,
        name: r.name,
        kind: r.type,
        type: r.type_raw,
        amount: r.cod_sen / 100,
        fee: r.cod_fee_sen / 100,
        net: r.net_sen / 100,
        delivered_on: r.completed_on,
        batch_date: dateToIso(r.batch_date || r.completed_on),  // tarikh diterima; null → masa import
      }));
    return { lines, columns: { sheet: sn, headers: parsed.headers, warnings: parsed.warnings } };
  }
  const legacy = parseLegacy(wb);
  return { lines: legacy.lines, columns: { ...(legacy.columns || {}), warnings: [`Bukan format SOA (${firstErr || 'tiada sheet'}) — dibaca cara lama, semak hasil`] } };
}

function parseLegacy(wb) {
  const lines = [];
  let columns = null;
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: true });
    const col = detectColumns(rows);
    if (col && !columns) columns = { sheet: sn, ...col };
    const start = col ? col.headerRow + 1 : 0;
    for (let r = start; r < rows.length; r++) {
      const row = rows[r];
      let tracking = col ? String(row[col.tracking] ?? '').trim().toUpperCase() : '';
      if (!TRACKING_RE.test(tracking)) {                       // tiada header / sel lain → cari corak NV... dalam baris
        const hit = row.map(c => String(c ?? '').toUpperCase().match(TRACKING_RE)).find(Boolean);
        tracking = hit ? hit[0] : '';
      } else tracking = tracking.match(TRACKING_RE)[0];
      if (!tracking) continue;
      const amount = col && col.amount >= 0 ? num(row[col.amount]) : null;
      if (amount === 0) continue;                                // parcel bukan COD (caj pos sahaja) / Returned — tiada kutipan
      lines.push({
        type: col && col.type >= 0 ? String(row[col.type] ?? '').trim() || null : null,
        batch_date: col && col.batchDate >= 0 ? dateToIso(row[col.batchDate]) : null,
        row_no: r + 1,
        tracking_number: tracking,
        name: col && col.name >= 0 ? String(row[col.name] ?? '').trim() || null : null,
        amount,
        fee: col && col.fee >= 0 ? num(row[col.fee]) : null,
        net: col && col.net >= 0 ? num(row[col.net]) : null,
        delivered_on: col && col.date >= 0 ? String(row[col.date] ?? '').trim() || null : null,
      });
    }
  }
  return { lines, columns };
}

// ─── Padankan baris dengan parcel ────────────────────────────────────────────
async function shipmentsByTracking(db, trackings) {
  const map = {};
  const uniq = [...new Set(trackings)];
  for (let i = 0; i < uniq.length; i += 200) {
    const { data, error } = await db.from('ninjavan_shipments')
      .select('id, tracking_number, status, cod_amount, cod_remitted_at, fighter_id, fighter_order_id')
      .eq('env', NV_ENV).in('tracking_number', uniq.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const s of data || []) map[s.tracking_number] = s;
  }
  return map;
}

function classify(line, sh) {
  if (!sh) return { result: 'unknown', note: 'Tracking tiada dalam sistem' };
  if (sh.cod_remitted_at) return { result: 'already', shipment_id: sh.id };
  if (line.kind ? line.kind !== 'completed' : (line.type && !/^(completed|delivered)$/i.test(line.type))) {
    return { result: 'mismatch', shipment_id: sh.id, note: `Jenis SOA: ${line.type || 'tiada kolum Type'}` };
  }
  if (sh.status !== 'Delivered') return { result: 'not_delivered', shipment_id: sh.id, note: `Status sistem: ${sh.status || '—'}` };
  if (!(Number(sh.cod_amount) > 0)) return { result: 'mismatch', shipment_id: sh.id, note: 'Parcel bukan COD dalam sistem' };
  if (line.amount != null && Math.abs(Number(line.amount) - Number(sh.cod_amount)) > 0.009) {
    return { result: 'mismatch', shipment_id: sh.id, note: `Fail RM${round2(line.amount)} · sistem RM${round2(sh.cod_amount)}` };
  }
  return { result: 'matched', shipment_id: sh.id };
}

/**
 * Proses satu fail laporan COD. Fail yang sama (hash) tidak diproses dua kali → { duplicate: true }.
 * meta: { source: 'email'|'upload', fileName, messageId, subject, from, emailDate, userId }
 */
export async function ingestRemittance(db, buffer, meta) {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const { data: dup } = await db.from('ninjavan_remittances').select('id, created_at').eq('file_hash', hash).maybeSingle();
  if (dup) return { duplicate: true, remittance_id: dup.id };

  const { lines, columns } = parseRemittanceFile(buffer);
  const { data: batch, error } = await db.from('ninjavan_remittances').insert({
    source: meta.source, message_id: meta.messageId || null, email_subject: meta.subject || null, email_from: meta.from || null,
    email_date: meta.emailDate || null, file_name: meta.fileName || null, file_hash: hash, rows_total: lines.length,
    columns: columns ? { sheet: columns.sheet, headers: columns.headers, warnings: columns.warnings || [] } : null, created_by: meta.userId || null,
  }).select('id').single();
  if (error) {
    if (/duplicate key/i.test(error.message)) return { duplicate: true };
    throw new Error(error.message);
  }

  // Tracking berulang dalam fail yang sama → kira sekali
  const seen = new Set();
  const uniqLines = lines.filter(l => (seen.has(l.tracking_number) ? false : seen.add(l.tracking_number)));
  const shByTn = await shipmentsByTracking(db, uniqLines.map(l => l.tracking_number));
  const rows = uniqLines.map(l => ({ ...l, ...classify(l, shByTn[l.tracking_number]) }));

  // Tanda parcel yang padan tepat
  // Tarikh diterima = Batch Date SOA (tarikh NinjaVan remit), bukan masa import — penting untuk backfill
  const byDate = {};
  for (const r of rows.filter(x => x.result === 'matched')) (byDate[r.batch_date || ''] ||= []).push(r.shipment_id);
  const updated = [], ledgerErrors = [];
  for (const [d, ids] of Object.entries(byDate)) {
    const res = await setCodRemitted(db, ids, { userId: meta.userId || null, remittanceId: batch.id, remittedAt: d || null });
    updated.push(...res.updated); ledgerErrors.push(...res.ledgerErrors);
  }
  const done = new Set(updated.map(u => u.id));
  for (const r of rows) if (r.result === 'matched' && !done.has(r.shipment_id)) { r.result = 'already'; }

  for (let i = 0; i < rows.length; i += 500) {
    const { error: e } = await db.from('ninjavan_remittance_lines').insert(rows.slice(i, i + 500).map(r => ({
      remittance_id: batch.id, row_no: r.row_no, tracking_number: r.tracking_number, name: r.name, amount: r.amount, fee: r.fee,
      delivered_on: r.delivered_on, shipment_id: r.shipment_id || null, result: r.result, note: r.note || null,
    })));
    if (e) throw new Error(e.message);
  }

  const count = k => rows.filter(r => r.result === k).length;
  const summary = {
    rows_total: rows.length,
    matched: count('matched'), already: count('already'), review: count('mismatch') + count('not_delivered'), unknown: count('unknown'),
    amount_file: round2(rows.reduce((n, r) => n + (Number(r.amount) || 0), 0)),
    amount_matched: round2(updated.reduce((n, s) => n + Number(s.cod_amount), 0)),
    fee_total: round2(rows.reduce((n, r) => n + (Number(r.fee) || 0), 0)),
    net_total: round2(rows.reduce((n, r) => n + (Number(r.net) || 0), 0)),
  };
  await db.from('ninjavan_remittances').update(summary).eq('id', batch.id);

  // Baris 'belum Delivered' dari batch lama — mungkin webhook Delivered dah sampai sekarang
  const rechecked = await recheckOpenLines(db, { userId: meta.userId || null });
  return { remittance_id: batch.id, ...summary, columns: columns?.headers || null, warnings: columns?.warnings || [], rechecked, ...(ledgerErrors.length ? { warning: ledgerErrors.join(' · ') } : {}) };
}

/** Semak semula baris 'not_delivered' terbuka: parcel yang kini Delivered & amaun sama → ditanda diterima */
export async function recheckOpenLines(db, { userId = null } = {}) {
  const { data: open } = await db.from('ninjavan_remittance_lines')
    .select('id, remittance_id, tracking_number, amount').eq('result', 'not_delivered').limit(2000);
  if (!open?.length) return 0;
  const shByTn = await shipmentsByTracking(db, open.map(l => l.tracking_number));
  let n = 0;
  for (const l of open) {
    const c = classify(l, shByTn[l.tracking_number]);
    if (c.result === 'not_delivered') continue;
    let result = c.result;
    if (result === 'matched') {
      const { updated } = await setCodRemitted(db, [c.shipment_id], { userId, remittanceId: l.remittance_id });
      if (!updated.length) result = 'already';
    }
    await db.from('ninjavan_remittance_lines').update({ result, note: c.note || null, shipment_id: c.shipment_id || null }).eq('id', l.id);
    n++;
  }
  return n;
}

/** Tindakan admin pada baris Perlu semak: confirm (tanda diterima walaupun beza) | dismiss (abaikan) */
export async function resolveLine(db, lineId, action, userId) {
  const { data: l } = await db.from('ninjavan_remittance_lines').select('id, remittance_id, shipment_id, result').eq('id', lineId).maybeSingle();
  if (!l) throw new Error('Baris tidak dijumpai');
  if (!OPEN.includes(l.result)) throw new Error('Baris ini sudah diselesaikan');
  const now = new Date().toISOString();
  if (action === 'confirm') {
    if (!l.shipment_id) throw new Error('Tiada parcel untuk ditanda');
    await setCodRemitted(db, [l.shipment_id], { userId, remittanceId: l.remittance_id, requireDelivered: false });
  }
  await db.from('ninjavan_remittance_lines')
    .update({ result: action === 'confirm' ? 'confirmed' : 'dismissed', resolved_at: now, resolved_by: userId }).eq('id', lineId);
}

/** Batal satu batch: semua parcel yang ditanda oleh batch ini kembali 'belum diterima' */
export async function undoRemittance(db, remittanceId, userId) {
  const { data: batch } = await db.from('ninjavan_remittances').select('id, undone_at').eq('id', remittanceId).maybeSingle();
  if (!batch) throw new Error('Batch tidak dijumpai');
  if (batch.undone_at) throw new Error('Batch ini sudah dibatalkan');
  const { data: ships } = await db.from('ninjavan_shipments').select('id').eq('cod_remittance_id', remittanceId);
  const { updated, ledgerErrors } = await setCodRemitted(db, (ships || []).map(s => s.id), { undo: true, userId, requireDelivered: false });
  const now = new Date().toISOString();
  await db.from('ninjavan_remittance_lines').update({ result: 'dismissed', note: 'Batch dibatalkan', resolved_at: now, resolved_by: userId })
    .eq('remittance_id', remittanceId).in('result', OPEN);
  // Lepaskan hash → fail yang sama boleh diproses semula selepas undo
  await db.from('ninjavan_remittances').update({ undone_at: now, undone_by: userId, file_hash: `undone:${remittanceId}` }).eq('id', remittanceId);
  return { reverted: updated.length, ledgerErrors };
}

/** Senarai batch terkini + baris Perlu semak (untuk panel Pos & COD) */
export async function remittanceOverview(db) {
  const [{ data: batches, error: e1 }, { data: review, error: e2 }] = await Promise.all([
    db.from('ninjavan_remittances').select('*').order('created_at', { ascending: false }).limit(30),
    db.from('ninjavan_remittance_lines').select('id, remittance_id, tracking_number, name, amount, delivered_on, result, note, shipment_id, created_at')
      .in('result', OPEN).order('created_at', { ascending: false }).limit(500),
  ]);
  if (e1 || e2) throw new Error(/does not exist|schema cache/i.test((e1 || e2).message) ? 'Migration 046 (remittance COD) belum dijalankan' : (e1 || e2).message);
  return { batches: (batches || []).map(({ columns, file_hash, ...b }) => ({ ...b, headers: columns?.headers || null, warnings: columns?.warnings || [] })), review: review || [] };
}
