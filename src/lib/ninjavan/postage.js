// Caj pos SEBENAR NinjaVan setiap order HQ (dari SOA — ninjavan_shipments.nv_charge_total) untuk kiraan untung.
// attachActualPostage(db, subs) isi s.nv_postage → calcPostage / calcCOGS (marketer-calc) guna nilai ini.
import { EST_POSTAGE_COD, EST_POSTAGE_FPX } from '@/lib/marketer-calc';
import { NV_ENV } from './api';
import { statusGroupOf, fighterPostageOf, FIGHTER_POSTAGE, FIGHTER_POSTAGE_COD_EXTRA } from './shipments';

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Untuk setiap order (perlu `id`) yang ada parcel NinjaVan berbayar caj:
 *   nv_postage = jumlah caj sebenar semua parcel order itu (termasuk caj return / parcel lama yang diganti)
 *                + anggaran bagi parcel aktif terkini yang belum muncul dalam SOA.
 * Order tanpa caj langsung → nv_postage tidak diset (calcPostage guna anggaran seperti dulu).
 * key: 'submission_id' (order HQ/marketer, lalai) | 'fighter_order_id' (order fighter yang guna akaun NinjaVan HQ).
 * Order fighter: sebelum SOA, anggaran = kadar bil fighter (RM4.50 +RM2 COD — sama dengan lejar & laporan fighter),
 * bukan anggaran HQ RM4/RM6; order fighter tanpa parcel juga diberi anggaran kadar fighter.
 * Mengubah objek dalam `subs` (mutasi) dan memulangkan `subs`.
 */
export async function attachActualPostage(db, subs, { key = 'submission_id' } = {}) {
  const ids = [...new Set((subs || []).map(s => s?.id).filter(Boolean))];
  if (!ids.length) return subs;
  const byOrder = {};
  const chunks = [];
  // 150 UUID setiap .in() — 200 hampir had panjang URL (~8KB) → HTTP 400 (sama seperti fetchByIds)
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  for (let i = 0; i < chunks.length; i += 6) {
    const res = await Promise.all(chunks.slice(i, i + 6).map(c => db.from('ninjavan_shipments')
      .select(`${key}, status, event, cod_amount, nv_charge_total, created_at`)
      .eq('env', NV_ENV).in(key, c)));
    for (const { data, error } of res) {
      if (error) {
        if (/nv_charge_total/.test(error.message)) return subs;   // migration 048 belum dijalankan → kekal anggaran
        throw new Error(error.message);
      }
      for (const r of data || []) (byOrder[r[key]] ||= []).push(r);
    }
  }
  const fighter = key === 'fighter_order_id';
  const estimateOf = sh => (fighter ? fighterPostageOf(sh) : Number(sh.cod_amount) > 0 ? EST_POSTAGE_COD : EST_POSTAGE_FPX);
  for (const s of subs) {
    if (!s) continue;
    const ships = byOrder[s.id] || [];
    const charged = ships.filter(x => x.nv_charge_total !== null && x.nv_charge_total !== undefined);
    const latest = ships.filter(x => !['cancelled', 'failed'].includes(statusGroupOf(x)))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (!charged.length) {
      if (!fighter) continue;                                    // HQ: calcPostage guna anggaran RM4/RM6
      if (latest) s.nv_postage = round2(estimateOf(latest));
      else if (!ships.length) s.nv_postage = round2(FIGHTER_POSTAGE + (s.payment_type === 'cod' ? FIGHTER_POSTAGE_COD_EXTRA : 0));
      continue;
    }
    let total = charged.reduce((n, x) => n + Number(x.nv_charge_total), 0);
    if (latest && (latest.nv_charge_total === null || latest.nv_charge_total === undefined)) total += estimateOf(latest);
    s.nv_postage = round2(total);
  }
  return subs;
}
