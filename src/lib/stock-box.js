// Packaging ikut produk (PACKAGING_LINKS): 1 packaging untuk setiap unit produk dalam parcel (termasuk add-on).
//   KTK-SGH kotak sabun → SGH-200G · KTK-GPM stiker garam masakan → GPM-500G
// Ditolak bila parcel live di-push ke NinjaVan, dipulangkan bila parcel dibatalkan sebelum pickup.
// Parcel COD yang di-return TIDAK memulangkan packaging (dah terpakai).
// Rujukan pergerakan: reference_id = "nv:<ninjavan_shipments.id>" — satu potongan sahaja bagi setiap packaging & parcel.
import { getProductBySku } from '@/lib/stock';
import { PACKAGING_LINKS } from '@/lib/stock-kinds';

export const BOX_SKU = 'KTK-SGH';
const refOf = shipment => `nv:${shipment.id}`;

/** Unit produk dalam parcel: order HQ = stok bersih yang ditolak untuk order itu; order fighter = items */
export async function unitsOf(db, shipment, sku, productId) {
  if (shipment.fighter_order_id) {
    const { data: fo } = await db.from('fighter_orders').select('items').eq('id', shipment.fighter_order_id).maybeSingle();
    return (Array.isArray(fo?.items) ? fo.items : []).filter(i => i?.sku === sku).reduce((t, i) => t + (Number(i.qty) || 0), 0);
  }
  if (!shipment.submission_id) return 0;
  const { data: mv } = await db.from('stock_movements').select('movement_type, qty')
    .eq('product_id', productId).eq('reference_id', shipment.submission_id).in('movement_type', ['out', 'return']);
  const net = (mv || []).reduce((t, m) => t + (m.movement_type === 'out' ? m.qty : -m.qty), 0);
  return Math.max(0, net);
}

async function deductOne(db, shipment, link) {
  const [pack, prod] = await Promise.all([getProductBySku(db, link.sku), getProductBySku(db, link.for)]);
  if (!pack || !prod) return 0;   // packaging belum didaftar → abaikan
  const { data: done } = await db.from('stock_movements').select('id').eq('product_id', pack.id)
    .eq('reference_id', refOf(shipment)).eq('movement_type', 'out').limit(1);
  if (done?.length) return 0;
  const qty = await unitsOf(db, shipment, link.for, prod.id);
  if (qty <= 0) return 0;
  const { error } = await db.from('stock_movements').insert({
    product_id: pack.id, movement_type: 'out', qty, reference_type: 'order', reference_id: refOf(shipment),
    notes: `${link.label} — NinjaVan ${shipment.tracking_number}`,
  });
  if (error) throw error;
  return qty;
}

/** Tolak semua packaging untuk satu parcel. Tidak pernah throw — kegagalan dilog sahaja (jangan ganggu push NinjaVan). */
export async function deductBoxesForShipment(db, shipment) {
  if (!shipment?.id || !shipment.tracking_number || shipment.env !== 'live' || shipment.is_test) return 0;
  let total = 0;
  for (const link of PACKAGING_LINKS) {
    try { total += await deductOne(db, shipment, link); }
    catch (e) { console.error(`[Stock] tolak ${link.sku} gagal (non-blocking):`, e.message); }
  }
  return total;
}

/** Pulangkan packaging parcel yang dibatalkan (sekali sahaja). Tidak pernah throw. */
export async function restoreBoxesForShipment(db, shipment) {
  if (!shipment?.id) return;
  for (const link of PACKAGING_LINKS) {
    try {
      const pack = await getProductBySku(db, link.sku);
      if (!pack) continue;
      const { data: mv } = await db.from('stock_movements').select('movement_type, qty').eq('product_id', pack.id).eq('reference_id', refOf(shipment));
      const out = (mv || []).filter(m => m.movement_type === 'out').reduce((t, m) => t + m.qty, 0);
      if (!out || (mv || []).some(m => m.movement_type === 'return')) continue;
      await db.from('stock_movements').insert({
        product_id: pack.id, movement_type: 'return', qty: out, reference_type: 'return', reference_id: refOf(shipment),
        notes: `${link.label} dipulang — parcel NinjaVan ${shipment.tracking_number || ''} dibatalkan`.trim(),
      });
    } catch (e) {
      console.error(`[Stock] pulang ${link.sku} gagal (non-blocking):`, e.message);
    }
  }
}
