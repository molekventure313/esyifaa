// Testimoni dari komen Facebook (server sahaja). Jadual: sql/051_fb_testimonials.sql
//  draf AI tanda komen testimoni → saveCandidates ('pending') → HQ lulus / tolak → forAds (MCP get_testimonials)
import { PRODUCTS } from '@/lib/products';

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const now = () => new Date().toISOString();
const KEYS = PRODUCTS.map(p => p.key);
const LABEL = Object.fromEntries(PRODUCTS.map(p => [p.key, p.label]));
const missing = e => /fb_testimonials/.test(e?.message || '') && /exist|schema cache/i.test(e.message);
const check = ({ data, error }) => {
  if (error) throw fail(missing(error) ? 'Jadual testimoni belum ada — run migration 051 dalam Supabase.' : error.message, 500);
  return data;
};

/** Simpan calon testimoni dari draf AI. Komen yang sudah ada dalam jadual tidak ditimpa (keputusan HQ kekal). */
export async function saveCandidates(admin, rows) {
  if (!rows.length) return 0;
  const { data, error } = await admin.from('fb_testimonials').upsert(rows, { onConflict: 'comment_id', ignoreDuplicates: true }).select('id');
  if (error) return 0;   // jadual belum ada / ralat — jangan gagalkan draf komen kerana testimoni
  return data?.length || 0;
}

export async function pendingCount(admin) {
  const { count, error } = await admin.from('fb_testimonials').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return error ? 0 : count || 0;
}

/** Semua testimoni untuk panel HQ (terbaru dulu). */
export async function listTestimonials(admin) {
  const rows = check(await admin.from('fb_testimonials').select('*').order('created_at', { ascending: false }).limit(300));
  return { testimonials: rows || [] };
}

/** HQ: lulus / tolak / kembalikan ke menunggu; boleh betulkan produk & ringkasan. */
export async function reviewTestimonial(admin, { id, status, product, summary, userId }) {
  const upd = { updated_at: now() };
  if (status !== undefined) {
    if (!['pending', 'approved', 'rejected'].includes(status)) throw fail('Status tidak sah.');
    Object.assign(upd, { status, reviewed_by: status === 'pending' ? null : userId, reviewed_at: status === 'pending' ? null : now() });
  }
  if (product !== undefined) {
    if (product && !KEYS.includes(product)) throw fail('Produk tidak sah.');
    upd.product = product || null;
  }
  if (summary !== undefined) upd.summary = String(summary || '').trim().slice(0, 600) || null;
  if (Object.keys(upd).length === 1) throw fail('Tiada perubahan.');
  const r = check(await admin.from('fb_testimonials').update(upd).eq('id', Number(id)).select('id'));
  if (!r?.length) throw fail('Testimoni tidak dijumpai.', 404);
}

/**
 * Untuk ejen iklan (MCP): testimoni yang HQ luluskan sahaja, tanpa nama / pautan orang yang menulis.
 * Kegunaan: rujukan ANGLE (masalah & perubahan yang kerap disebut) — bukan untuk dipetik bulat-bulat.
 */
export async function forAds(admin, { product, limit } = {}) {
  if (product && !KEYS.includes(product)) throw Object.assign(new Error(`Produk tidak dikenali. Pilihan: ${KEYS.join(', ')}`), { toolError: true });
  let q = admin.from('fb_testimonials').select('product, summary, message, commented_at').eq('status', 'approved');
  if (product) q = q.eq('product', product);
  const { data, error } = await q.order('commented_at', { ascending: false, nullsFirst: false }).limit(Math.min(Math.max(Number(limit) || 30, 1), 100));
  if (error) throw new Error(missing(error) ? 'Jadual testimoni belum ada (migration 051).' : error.message);
  return {
    usage: 'Rujukan angle sahaja: kenal pasti masalah & perubahan yang kerap disebut pelanggan, kemudian olah dengan ayat sendiri. JANGAN petik bulat-bulat, jangan guna nama orang, jangan tambah dakwaan menyembuh / jaminan hasil / tempoh berkesan, dan patuhi polisi Meta.',
    count: (data || []).length,
    testimonials: (data || []).map(t => ({
      product: t.product, product_label: LABEL[t.product] || null,
      summary: t.summary, comment_text: t.message, date: t.commented_at ? t.commented_at.slice(0, 10) : null,
    })),
  };
}
