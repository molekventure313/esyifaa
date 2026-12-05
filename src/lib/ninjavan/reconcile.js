// Rekonsiliasi parcel NinjaVan (sejak mula guna API): status bayaran setiap parcel + caj SEBENAR dari SOA (nv_*).
// Dipakai tab "🧾 Rekonsiliasi" di Pos & COD HQ.
import { productOf } from '@/lib/products';
import { NV_ENV } from './api';
import { statusGroupOf } from './shipments';

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 864e5;
const daysSince = d => (d ? Math.floor((Date.now() - new Date(d).getTime()) / DAY) : null);

// Anggaran lama (calcPostage) — untuk banding dengan caj sebenar
export const EST_COD = 6;
export const EST_FPX = 4;
// Ambang isu
export const FLOATING_DAYS = 14;      // COD Delivered belum dibayar NinjaVan > 14 hari (sama dengan amaran UNPAID_COD_DAYS)
export const CHARGE_LATE_DAYS = 4;    // Delivered / Return > 4 hari tapi caj belum muncul dalam SOA
export const CHARGE_HIGH = 10;        // caj sebenar > RM10 (luar biasa)

/**
 * Kategori bayaran:
 *  cod_received  — COD Delivered & NinjaVan dah remit
 *  cod_floating  — COD Delivered, belum remit
 *  fpx           — bukan COD (bayar dahulu) & Delivered
 *  in_progress   — belum selesai (pickup / perjalanan / gagal hantar)
 *  returned      — Return
 *  cancelled     — Dibatal / gagal dicipta
 */
function payStatusOf(group, cod, remitted) {
  if (group === 'delivered') return cod > 0 ? (remitted ? 'cod_received' : 'cod_floating') : 'fpx';
  if (group === 'returned') return 'returned';
  if (group === 'cancelled' || group === 'failed' || group === 'none') return 'cancelled';
  return 'in_progress';
}

/** 'YYYY-MM-DD' (waktu Malaysia) → ISO */
const myt = (d, end) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}+08:00`).toISOString() : null);

/** opts: { scope: 'all'|'hq'|'fighter', from, to ('YYYY-MM-DD', tarikh parcel dicipta) } */
export async function buildReconciliation(db, { scope = 'all', from = null, to = null } = {}) {
  const all = [];
  for (let off = 0; ; off += 1000) {
    let q = db.from('ninjavan_shipments')
      .select(`id, submission_id, fighter_order_id, fighter_id, tracking_number, status, event, cod_amount, is_test, created_at, delivered_at, returned_at, last_event_at,
        cod_remitted_at, cod_remittance_id, nv_cod_fee, nv_delivery_fee, nv_sst, nv_charge_total, nv_net, nv_soa_type, nv_charged_at,
        submission:submissions(full_name, phone, source), fighter_order:fighter_orders(full_name, phone, source)`)
      .eq('env', NV_ENV)
      .order('created_at', { ascending: false })
      .range(off, off + 999);
    if (scope === 'hq') q = q.is('fighter_order_id', null);
    else if (scope === 'fighter') q = q.not('fighter_order_id', 'is', null);
    if (myt(from)) q = q.gte('created_at', myt(from));
    if (myt(to, true)) q = q.lte('created_at', myt(to, true));
    const { data, error } = await q;
    if (error) throw new Error(/nv_charge_total/.test(error.message) ? 'Migration 048 (caj NinjaVan) belum dijalankan' : error.message);
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const fids = [...new Set(all.map(r => r.fighter_id).filter(Boolean))];
  const { data: people } = fids.length ? await db.from('profiles').select('id, full_name, marketer_code').in('id', fids) : { data: [] };
  const fighterName = Object.fromEntries((people || []).map(p => [p.id, `${p.full_name} (${p.marketer_code})`]));

  const parcels = all.filter(r => !r.is_test).map(r => {
    const group = statusGroupOf(r);
    const cod = Number(r.cod_amount) || 0;
    const pay = payStatusOf(group, cod, !!r.cod_remitted_at);
    const who = r.fighter_order_id ? r.fighter_order : r.submission;
    const charged = r.nv_charge_total !== null && r.nv_charge_total !== undefined;
    // Selesai = Delivered, atau sudah sampai semula ke kita (RTS initiated masih dalam perjalanan balik → belum)
    const finishedAt = group === 'delivered' ? (r.delivered_at || r.last_event_at)
      : r.status === 'Returned to Sender' ? (r.returned_at || r.last_event_at) : null;
    const issues = [];
    // sama dengan amaran alerts.js: Delivered lebih FLOATING_DAYS × 24 jam lalu
    const unpaidLate = pay === 'cod_floating' && !!finishedAt && Date.now() - new Date(finishedAt).getTime() > FLOATING_DAYS * DAY;
    if (unpaidLate) issues.push(`NinjaVan belum bayar COD ${daysSince(finishedAt)} hari`);
    if (!charged && finishedAt && daysSince(finishedAt) > CHARGE_LATE_DAYS) issues.push('Caj belum muncul dalam SOA');
    if (charged && Number(r.nv_charge_total) > CHARGE_HIGH) issues.push(`Caj tinggi RM${round2(r.nv_charge_total)}`);
    if (charged && pay === 'cancelled') issues.push('Parcel batal tapi dicaj');
    if (r.cod_remitted_at && group !== 'delivered') issues.push('COD diterima tapi status bukan Delivered');
    return {
      id: r.id, tracking_number: r.tracking_number, status: r.status, group, pay,
      name: who?.full_name || '—', phone: who?.phone || '', product: productOf(who?.source) || 'lain',
      fighter: r.fighter_order_id ? (fighterName[r.fighter_id] || 'Fighter') : null,
      created_at: r.created_at, finished_at: finishedAt,
      cod_amount: cod, cod_remitted_at: r.cod_remitted_at,
      charged, cod_fee: r.nv_cod_fee, delivery_fee: r.nv_delivery_fee, sst: r.nv_sst, charge_total: r.nv_charge_total,
      net: r.nv_net, soa_type: r.nv_soa_type, charged_at: r.nv_charged_at,
      estimate: group === 'cancelled' || group === 'failed' ? 0 : (cod > 0 ? EST_COD : EST_FPX),
      unpaid_late: unpaidLate,
      issues,
    };
  });

  // ── Ringkasan ──
  const by = k => parcels.filter(p => p.pay === k);
  const sum = (arr, f) => round2(arr.reduce((n, p) => n + (Number(f(p)) || 0), 0));
  const pays = {};
  for (const k of ['cod_received', 'cod_floating', 'fpx', 'in_progress', 'returned', 'cancelled']) {
    const a = by(k);
    pays[k] = { count: a.length, cod: sum(a, p => p.cod_amount), charge: sum(a, p => p.charge_total), net: sum(a, p => p.net) };
  }
  const chargedP = parcels.filter(p => p.charged);
  const codCharged = chargedP.filter(p => p.cod_amount > 0), fpxCharged = chargedP.filter(p => !(p.cod_amount > 0));
  const avg = a => (a.length ? round2(sum(a, p => p.charge_total) / a.length) : null);
  const done = parcels.filter(p => p.finished_at);
  return {
    env: NV_ENV,
    first_parcel_at: all.length ? all[all.length - 1].created_at : null,
    total: parcels.length,
    pays,
    charges: {
      charged_count: chargedP.length,
      uncharged_done: done.filter(p => !p.charged).length,
      total: sum(chargedP, p => p.charge_total),
      cod_fee: sum(chargedP, p => p.cod_fee), delivery_fee: sum(chargedP, p => p.delivery_fee), sst: sum(chargedP, p => p.sst),
      estimate_same: sum(chargedP, p => (p.cod_amount > 0 ? EST_COD : EST_FPX)),
      avg_cod: avg(codCharged), avg_fpx: avg(fpxCharged), avg_returned: avg(chargedP.filter(p => p.pay === 'returned')),
    },
    cod: {
      collected: round2(pays.cod_received.cod + pays.cod_floating.cod),
      received: pays.cod_received.cod,
      received_net: pays.cod_received.net,     // jumlah Full Net NinjaVan bagi parcel COD diterima
      floating: pays.cod_floating.cod,
    },
    issues_count: parcels.filter(p => p.issues.length).length,
    unpaid_late: {
      count: parcels.filter(p => p.unpaid_late).length,
      amount: sum(parcels.filter(p => p.unpaid_late), p => p.cod_amount),
    },
    thresholds: { floating_days: FLOATING_DAYS, charge_late_days: CHARGE_LATE_DAYS, charge_high: CHARGE_HIGH, est_cod: EST_COD, est_fpx: EST_FPX },
    parcels,
  };
}
