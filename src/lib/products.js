import { PACKAGING_LINKS, packagingOf } from '@/lib/stock-kinds';
import { parseAmount, calcCOGS } from '@/lib/marketer-calc';

// Produk fizikal untuk kos ads + laporan sales ikut produk.
// Sales satu order dikira pada PRODUK UTAMA order (ikut source) — termasuk semua add-on
// (cth: Sabun Garam + add-on Kasturi → semua masuk Sabun Garam).
export const PRODUCTS = [
  { key: 'sabun-garam',      label: 'Sabun Garam',      short: 'Sabun' },
  { key: 'garam-pengasihan', label: 'Garam Pengasihan', short: 'Garam' },
  { key: 'kasturi-kijang',   label: 'Kasturi Kijang',   short: 'Kasturi' },
];

export const PRODUCT_KEYS = PRODUCTS.map(p => p.key);

// Kategori ads sahaja (bukan produk fizikal): belanja iklan Pengisian / rawatan / produk digital.
// Sales-nya = order bukan fizikal (productOf null).
export const DIGITAL_AD = { key: 'pengisian', label: 'Pengisian / Digital', short: 'Pengisian' };
export const AD_PRODUCT_KEYS = [...PRODUCT_KEYS, DIGITAL_AD.key];
// ads_spend.product → kunci produk fizikal, atau 'pengisian'. Nilai lama/tak dikenali → sabun-garam.
const adKey = p => AD_PRODUCT_KEYS.includes(p) ? p : 'sabun-garam';

// source order → key produk (null = bukan produk fizikal)
export function productOf(source) {
  const s = source || '';
  if (s.startsWith('sabun-garam'))      return 'sabun-garam';     // sabun-garam, sabun-garam-1 … -5
  if (s.startsWith('garam-pengasihan')) return 'garam-pengasihan';
  if (s.startsWith('kasturi-kijang'))   return 'kasturi-kijang';
  return null;
}

// Tapis query submissions ikut produk: key produk fizikal, atau 'digital' (Pengisian / rawatan / lain-lain)
export function applyProductFilter(q, product) {
  if (!product || product === 'all') return q;
  if (product === 'digital') {
    return PRODUCT_KEYS.reduce((acc, k) => acc.not('source', 'like', `${k}%`), q);
  }
  return PRODUCT_KEYS.includes(product) ? q.like('source', `${product}%`) : q;
}

// ─── Penapis ikut SP (salespage) ─────────────────────────────────────────────
// SP HQ dikenal pasti ikut `source` order. SP Generator (/s/<slug>) guna source sama dengan SP HQ produknya,
// jadi dikenal pasti ikut landing_page_url — dan dikecualikan dari SP HQ. Order WhatsApp (bukan dari SP) dikecualikan.
export const SP_FILTER_GROUPS = [
  { label: '🧼 Sabun Garam', items: [
    ['sabun-garam',   '/sabun-garam'],
    ['sabun-garam-1', '/sabun-garam-1 — Saka/Sihir'],
    ['sabun-garam-2', '/sabun-garam-2 — Lenguh Badan'],
    ['sabun-garam-3', '/sabun-garam-3 — Sakit Misteri'],
    ['sabun-garam-4', '/sabun-garam-4 — Emosi/Bisikan'],
    ['sabun-garam-5', '/sabun-garam-5 — Anak Meracau'],
  ] },
  { label: '🧂 Garam & 🌿 Kasturi', items: [
    ['garam-pengasihan', '/garam-pengasihan'],
    ['kasturi-kijang',   '/kasturi-kijang'],
    ['kasturi-kijang-1', '/kasturi-kijang-1 — Kena Himpit'],
    ['kasturi-kijang-2', '/kasturi-kijang-2 — Anak Meracau'],
    ['kasturi-kijang-3', '/kasturi-kijang-3 — Sesak Dada'],
    ['kasturi-kijang-4', '/kasturi-kijang-4 — Tengkuk Berat'],
    ['kasturi-kijang-5', '/kasturi-kijang-5 — Wangian Solat'],
  ] },
  { label: '✨ Pengisian / Rawatan', items: [
    ['pengisian-esyifa', '/pengisian-esyifa (+ Tasbih, Rawat Sendiri)'],
    ['ruqyah-harian',    '/ruqyah-harian'],
    ['ruqyah-harian-1',  '/ruqyah-harian-1 — Lakonan Masa Rawatan'],
    ['ruqyah-harian-2',  '/ruqyah-harian-2 — Hanya Pesakit Yang Tahu'],
    ['ruqyah-harian-3',  '/ruqyah-harian-3 — Sihir Harian vs Berubat Sebulan Sekali'],
    ['ruqyah-harian-4',  '/ruqyah-harian-4 — Kira Kos Berubat'],
    ['ruqyah-harian-5',  '/ruqyah-harian-5 — Punca Di Tangan Tukang Sihir'],
    ['fsp-checkout',     '/fsp-checkout — Rawatan RM50'],
    ['e-video',          '/e-video'],
  ] },
];
const SP_SOURCES = SP_FILTER_GROUPS.flatMap(g => g.items.map(([k]) => k));

export function spFilterLabel(sp, spPages = []) {
  if (!sp || sp === 'all') return null;
  if (sp.startsWith('s:')) {
    const slug = sp.slice(2);
    return `🧩 /s/${slug}${spPages.find(p => p.slug === slug)?.title ? ` — ${spPages.find(p => p.slug === slug).title}` : ''}`;
  }
  return `🧭 ${SP_FILTER_GROUPS.flatMap(g => g.items).find(([k]) => k === sp)?.[1].split(' ')[0] || sp}`;
}

// Tapis query submissions ikut SP. sp: 'all' | <source SP HQ> | 's:<slug>' (SP Generator)
export function applySpFilter(q, sp) {
  if (!sp || sp === 'all') return q;
  if (sp.startsWith('s:')) {
    const slug = sp.slice(2).toLowerCase().replace(/[^a-z0-9-]/g, '');
    return slug ? q.ilike('landing_page_url', `%/s/${slug}%`) : q;
  }
  if (!SP_SOURCES.includes(sp)) return q;
  return q.eq('source', sp)
    .neq('order_channel', 'whatsapp')
    .or('landing_page_url.is.null,landing_page_url.not.ilike.*/s/*');
}

// Order produk fizikal (perlu dihantar / export NinjaVan): semua COD + FPX produk fizikal
export const isPhysicalOrder = o => o.payment_type === 'cod' || (o.payment_type === 'fpx_payment' && !!productOf(o.source));

const round2 = n => parseFloat((n || 0).toFixed(2));

/**
 * Ringkasan ikut produk.
 * @param subs  submissions (completed) — perlu source, amount_paid, notes
 * @param ads   ads_spend rows — perlu product, amount
 * @returns [{ key, label, short, orders, sales, ads, roas }]
 */
// Baris Pengisian / Digital hanya muncul bila ada ads kategori itu.
export function summarizeByProduct(subs, ads) {
  const all = [...PRODUCTS, DIGITAL_AD];
  const map = Object.fromEntries(all.map(p => [p.key, { ...p, orders: 0, sales: 0, ads: 0 }]));
  for (const s of subs) {
    const k = productOf(s.source) || DIGITAL_AD.key;
    map[k].orders += 1;
    map[k].sales  += parseAmount(s);
  }
  for (const a of ads) map[adKey(a.product)].ads += parseFloat(a.amount) || 0;
  return all.filter(p => p !== DIGITAL_AD || map[p.key].ads > 0).map(p => {
    const r = map[p.key];
    return { ...r, sales: round2(r.sales), ads: round2(r.ads), roas: r.ads > 0 ? round2(r.sales / r.ads) : null };
  });
}

/**
 * Simpan ads SATU hari untuk satu produk (upsert). amount 0/kosong → padam.
 * marketerId null = HQ.
 */
export async function upsertDailyAds(adminClient, { marketerId, spendDate, product, amount, userId }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spendDate || '')) throw new Error('Tarikh tidak sah.');
  if (!PRODUCT_KEYS.includes(product)) throw new Error('Produk tidak sah.');
  const todayMY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
  if (spendDate > todayMY) throw new Error('Tidak boleh isi ads untuk tarikh akan datang.');

  const value = amount === '' || amount === null || amount === undefined ? 0 : parseFloat(amount);
  if (!Number.isFinite(value) || value < 0) throw new Error('Jumlah tidak sah.');

  let q = adminClient.from('ads_spend').select('id').eq('spend_date', spendDate).eq('product', product);
  q = marketerId ? q.eq('marketer_id', marketerId) : q.is('marketer_id', null);
  const { data: existing, error: selErr } = await q.order('id');
  if (selErr) throw selErr;
  const rows = existing || [];

  // HQ (marketer_id NULL) boleh ada rekod berganda dari borang lama — satukan jadi satu
  const [keep, ...extra] = rows;
  if (extra.length) {
    const { error } = await adminClient.from('ads_spend').delete().in('id', extra.map(r => r.id));
    if (error) throw error;
  }

  if (value === 0) {
    if (keep) {
      const { error } = await adminClient.from('ads_spend').delete().eq('id', keep.id);
      if (error) throw error;
    }
    return null;
  }

  const amt = round2(value);
  const { data, error } = keep
    ? await adminClient.from('ads_spend').update({ amount: amt }).eq('id', keep.id).select().single()
    : await adminClient.from('ads_spend')
        .insert({ marketer_id: marketerId || null, spend_date: spendDate, product, amount: amt, ...(marketerId ? {} : { created_by: userId || null }) })
        .select().single();
  if (error) throw error;
  return data;
}

// ─── Jadual harian ikut produk (page Gaji marketer & page Kos Ads HQ) ─────────

const MYT_MS = 8 * 3600 * 1000;
const toMYTDate = (ts) => new Date(new Date(ts).getTime() + MYT_MS).toISOString().split('T')[0];
export const todayMYT = () => new Date(Date.now() + MYT_MS).toISOString().split('T')[0];

// 'YYYY-MM' → julat bulan (MYT). Param tak sah → bulan semasa.
export function monthRange(monthParam) {
  const m = /^\d{4}-\d{2}$/.test(monthParam || '') ? monthParam : todayMYT().slice(0, 7);
  const [year, month] = m.split('-');
  const lastDayNum = new Date(Date.UTC(parseInt(year), parseInt(month), 0)).getUTCDate();
  const firstDay = `${year}-${month}-01`;
  const lastDay  = `${year}-${month}-${String(lastDayNum).padStart(2, '0')}`;
  return { month: m, year, mon: month, lastDayNum, firstDay, lastDay, from: `${firstDay}T00:00:00+08:00`, to: `${lastDay}T23:59:59+08:00` };
}

/**
 * Julat tarikh (waktu Malaysia) untuk penapis tempoh order.
 * period: 'today' | 'yesterday' | 'month' | 'year' | 'all' → { from, to } (ISO +08:00) atau null (semua)
 */
export function periodRange(period) {
  const today = todayMYT();
  const day = (d, end) => `${d}T${end ? '23:59:59' : '00:00:00'}+08:00`;
  if (period === 'today') return { from: day(today), to: day(today, true) };
  if (period === 'yesterday') {
    const y = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
    return { from: day(y), to: day(y, true) };
  }
  if (period === 'month') return { from: day(`${today.slice(0, 7)}-01`), to: day(today, true) };
  if (period === 'year')  return { from: day(`${today.slice(0, 4)}-01-01`), to: day(today, true) };
  return null;
}

// Kos seunit produk dari stock_summary → param untuk calcCOGS
// SKU yang kosnya masuk COGS. Packaging (PACKAGING_LINKS: kotak sabun KTK-SGH, stiker garam KTK-GPM) ditambah ke kos produk seunit.
export const COST_SKUS = ['SGH-200G', 'KKE-01', 'GPM-500G', ...PACKAGING_LINKS.map(l => l.sku)];
export const fullUnitCost = (map, sku) => (map[sku] || 0) + packagingOf(sku).reduce((t, k) => t + (map[k] || 0), 0);
export const sabunUnitCost = map => fullUnitCost(map, 'SGH-200G');
export const garamUnitCost = map => fullUnitCost(map, 'GPM-500G');

export async function fetchProductCosts(adminClient) {
  const map = {};
  try {
    const { data } = await adminClient.from('stock_summary').select('sku, avg_cost_per_unit').in('sku', COST_SKUS);
    (data || []).forEach(s => { map[s.sku] = parseFloat(s.avg_cost_per_unit || 0); });
  } catch (_) { /* ignore — COGS produk = 0 */ }
  return { sabunCost: sabunUnitCost(map), kasturiCost: map['KKE-01'] || 0, garamCost: garamUnitCost(map) };
}

// Order bukan fizikal + ads kategori Pengisian / Digital (ads diisi dari Ads Hub, bukan borang harian)
const OTHER = { key: 'lain-lain', label: 'Pengisian / Lain-lain', short: 'Lain', editable: false };

// Stat satu kumpulan order + ads → { orders, sales, ads, cogs, profit, roas }
function groupStats(subs, adsAmount, costs) {
  const sales = subs.reduce((t, s) => t + parseAmount(s), 0);
  const cogs  = calcCOGS(subs, costs);
  return {
    orders: subs.length,
    sales:  round2(sales),
    ads:    round2(adsAmount),
    cogs:   round2(cogs),
    profit: round2(sales - adsAmount - cogs),
    roas:   adsAmount > 0 ? round2(sales / adsAmount) : null,
  };
}

// Pecahan ikut produk untuk satu set order + ads. 'Lain-lain' hanya bila ada sales bukan fizikal.
function productBreakdown(subs, ads, costs) {
  const rows = PRODUCTS.map(p => {
    const pSubs = subs.filter(s => productOf(s.source) === p.key);
    const pAds  = ads.filter(a => adKey(a.product) === p.key).reduce((t, a) => t + (parseFloat(a.amount) || 0), 0);
    return { ...p, editable: true, ...groupStats(pSubs, pAds, costs) };
  });
  const others = subs.filter(s => !productOf(s.source));
  const otherAds = ads.filter(a => adKey(a.product) === DIGITAL_AD.key).reduce((t, a) => t + (parseFloat(a.amount) || 0), 0);
  if (others.length || otherAds) rows.push({ ...OTHER, ...groupStats(others, otherAds, costs) });
  return rows;
}

/**
 * Jadual harian sebulan (1hb → hujung bulan) + ringkasan produk bulanan.
 * @param subs  submissions completed (perlu: source, amount_paid, notes, problem, qty, payment_type, created_at)
 * @param ads   ads_spend (perlu: amount, spend_date, product)
 * @param commissionPct  null = tiada komisen (HQ)
 */
export function buildMonthlyBreakdown({ subs, ads, range, costs, commissionPct = null }) {
  const today = todayMYT();
  const days = [];
  for (let i = 1; i <= range.lastDayNum; i++) {
    const date    = `${range.year}-${range.mon}-${String(i).padStart(2, '0')}`;
    const daySubs = subs.filter(s => toMYTDate(s.created_at) === date);
    const dayAds  = ads.filter(a => a.spend_date === date);
    const adsTotal = dayAds.reduce((t, a) => t + (parseFloat(a.amount) || 0), 0);
    const stats   = groupStats(daySubs, adsTotal, costs);
    const isFuture = date > today;
    days.push({
      date, isFuture, isToday: date === today,
      ...stats,
      komisen: commissionPct === null ? null : round2(Math.max(0, stats.profit * commissionPct / 100)),
      missingAds: !isFuture && stats.orders > 0 && adsTotal === 0,
      products: productBreakdown(daySubs, dayAds, costs),
    });
  }
  return { days, productSummary: productBreakdown(subs, ads, costs) };
}
