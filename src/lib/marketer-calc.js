// Kiraan bersama untuk marketer — stats (dashboard), gaji, orders.
// Satu sumber supaya angka sales/COGS sama di semua page.

// COD orders kadang simpan amount dalam notes: [AMOUNT: MYR 95.00]
export function parseAmount(s) {
  if (s.amount_paid && parseFloat(s.amount_paid) > 0) return parseFloat(s.amount_paid);
  const m = (s.notes || '').match(/\[AMOUNT:\s*(?:RM|MYR)\s*([0-9.]+)\]/i);
  return m ? parseFloat(m[1]) : 0;
}

// ─── Struktur komisen marketer (bulanan) ──────────────────────────────────────
// Profit ≥ RM10,000 → 10% dari SELURUH profit · profit < RM10,000 → 5%. Profit negatif → tiada komisen.
export const COMMISSION_TIER = { threshold: 10000, high: 10, low: 5 };
export const commissionPctFor = profit => (profit >= COMMISSION_TIER.threshold ? COMMISSION_TIER.high : COMMISSION_TIER.low);
export const calcKomisen = (profit, pct = commissionPctFor(profit)) =>
  parseFloat((Math.max(0, profit) * pct / 100).toFixed(2));

// ─── Teamsale (marketer yang ada ketua) ───────────────────────────────────────
// Teamsale: 30% dari profit selepas ads (tiada basic). Ketua: override 10% dari profit setiap teamsale.
// Kadar komisen ketua (5%/10%) ditentukan oleh profit SENDIRI + profit SEMUA teamsale, dikenakan pada profit sendiri.
export const TEAMSALE_PCT = 30;
export const LEADER_OVERRIDE_PCT = 10;

/**
 * Komisen ketua + team untuk satu tempoh.
 * @param ownProfit    profit ketua sendiri (sales − COGS − ads ketua)
 * @param teamProfits  [{ id, profit }] profit setiap teamsale
 * @returns { rate, komisen, override, team: [{ id, profit, komisen, override }] }
 */
export function calcLeaderPay(ownProfit, teamProfits = []) {
  const team = teamProfits.map(t => ({
    ...t,
    komisen:  calcKomisen(t.profit, TEAMSALE_PCT),
    override: calcKomisen(t.profit, LEADER_OVERRIDE_PCT),
  }));
  const combined = ownProfit + teamProfits.reduce((s, t) => s + (t.profit || 0), 0);
  const rate     = commissionPctFor(combined);
  const override = parseFloat(team.reduce((s, t) => s + t.override, 0).toFixed(2));
  return { rate, komisen: calcKomisen(ownProfit, rate), override, team, combined_profit: parseFloat(combined.toFixed(2)) };
}

// Caj payment gateway FPX (CHIP) setiap transaksi
export const FPX_FEE = 1;

const isPhysical = s => ['sabun', 'garam-pengasihan', 'kasturi-kijang'].some(p => (s.source || '').includes(p));

// Add-on disimpan sama ada dalam notes "[ADD-ON: X ...]" atau problem "Add-On: X ..."
// Hadiah percuma Kasturi (kasturiGift) berasingan dari add-on — pelanggan boleh dapat kedua-duanya.
const addonText = s => `${s.notes || ''} ${s.problem || ''}`;
// Kuantiti produk utama satu order.
// Teks dulu — column qty DEFAULT 1 dan order FPX tak isi column tu (FPX 3 unit tersimpan qty=1).
//   COD notes: "[QTY: 3 unit]" · Pakej: "3 Unit" (sabun) / "6 Pek (...)" (garam) / "5 Botol (...)" (kasturi)
export function orderQty(s) {
  const qtyTag = (s.notes || '').match(/\[QTY:\s*(\d+)\s*unit\]/i);
  if (qtyTag) return parseInt(qtyTag[1]);
  const pakej = `${s.problem || ''} ${s.notes || ''}`.match(/Pakej:\s*(\d+)\s*(Unit|Pek|Botol)/i);
  if (pakej) return parseInt(pakej[1]);
  return parseInt(s.qty) || 1;
}

const sumQty = (arr, match) => arr.filter(match).reduce((t, s) => t + orderQty(s), 0);

// Kuantiti satu add-on dalam teks order. Order WhatsApp custom tulis "x3" selepas nama
// (cth "[ADD-ON: Kasturi Kijang x3 +RM60]"); tiada "x" = 1 unit (semua order lama & borang SP).
const ADDON_SEG = {
  kasturi:     /(?:\[ADD-ON:|Add-On:)\s*Kasturi Kijang([^|\]]*)/i,
  kasturiGift: /(?:Free Gift:\s*(?:Minyak )?Kasturi Kijang|\[FREE GIFT:\s*Kasturi Kijang)([^|\]]*)/i,
  sabun:       /(?:\[ADD-ON:|Add-On:)\s*Sabun Garam([^|\]]*)/i,
  garam:       /(?:\[ADD-ON:|Add-On:)\s*Garam (?:Masakan )?Pengasihan([^|\]]*)/i,
};
const segQty = (text, re) => {
  const m = text.match(re);
  if (!m) return 0;
  const x = (m[1] || '').match(/\bx\s*(\d+)/i);
  return x ? Math.max(1, parseInt(x[1])) : 1;
};

// Kuantiti add-on dalam SATU order → { sabun, kasturi, garam, kasturiGift } (0 = tiada)
export const addonQtyOf = s => {
  const t = addonText(s);
  return Object.fromEntries(Object.entries(ADDON_SEG).map(([k, re]) => [k, segQty(t, re)]));
};

// Add-on dalam SATU order → { sabun, kasturi, garam, kasturiGift } (boolean)
export const addonsOf = s => Object.fromEntries(Object.entries(addonQtyOf(s)).map(([k, q]) => [k, q > 0]));

const sumAddon = (arr, key) => arr.reduce((t, s) => t + addonQtyOf(s)[key], 0);

// Unit produk (produk utama ikut qty + add-on ikut kuantiti — lalai 1 unit setiap order)
export function productUnits(arr) {
  return {
    sabun:   sumQty(arr, s => (s.source || '').includes('sabun'))            + sumAddon(arr, 'sabun'),
    kasturi: sumQty(arr, s => (s.source || '').startsWith('kasturi-kijang')) + sumAddon(arr, 'kasturi') + sumAddon(arr, 'kasturiGift'),
    garam:   sumQty(arr, s => (s.source || '').startsWith('garam-pengasihan')) + sumAddon(arr, 'garam'),
  };
}

// Kos produk sahaja (tanpa postage)
export function calcProductCOGS(arr, { sabunCost = 0, kasturiCost = 0, garamCost = 0 } = {}) {
  const u = productUnits(arr);
  return parseFloat((u.sabun * sabunCost + u.kasturi * kasturiCost + u.garam * garamCost).toFixed(2));
}

// Anggaran pos bila caj sebenar NinjaVan belum ada (order zaman CSV / parcel belum muncul dalam SOA)
export const EST_POSTAGE_FPX = 4;
export const EST_POSTAGE_COD = 6;

/**
 * Kos pos satu order fizikal. Guna caj SEBENAR NinjaVan (s.nv_postage — diisi oleh attachActualPostage dari
 * lib/ninjavan/postage.js: COD fee + pos + SST dari SOA) bila ada; jika tiada → anggaran FPX RM4 / COD RM6.
 */
export function postageOf(s) {
  if (!isPhysical(s)) return 0;
  if (typeof s.nv_postage === 'number') return s.nv_postage;
  return s.payment_type === 'cod' ? EST_POSTAGE_COD : s.payment_type === 'fpx_payment' ? EST_POSTAGE_FPX : 0;
}

// Postage sahaja — caj sebenar NinjaVan jika ada, jika tiada anggaran FPX RM4 / COD RM6 (order produk fizikal)
export function calcPostage(arr) {
  return parseFloat(arr.reduce((n, s) => n + postageOf(s), 0).toFixed(2));
}

// COGS — kos produk (sabun + kasturi + garam, termasuk add-on) + postage
export function calcCOGS(arr, costs = {}) {
  return parseFloat((calcProductCOGS(arr, costs) + calcPostage(arr)).toFixed(2));
}
