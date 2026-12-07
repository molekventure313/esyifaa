import { NextResponse } from 'next/server';
import { guard, STAFF } from '@/lib/auth';
import { newApiKey } from '@/lib/ads-hub/mcp';

// API key MCP E-Syifa untuk pengguna sendiri (Dashboard → Stok → Sambung Claude).
// Staf admin: key hanya nampak alat stok (get_stock, add_stock, adjust_stock). super_admin: key HQ penuh.
// GET senarai · POST jana (key penuh dipulangkan SEKALI sahaja) · DELETE ?id=<key id> batalkan.
export const dynamic = 'force-dynamic';

const MAX_KEYS = 5;
const list = (admin, uid) => admin.from('mcp_api_keys')
  .select('id, name, key_last4, created_at, last_used_at').eq('marketer_id', uid).is('revoked_at', null)
  .order('created_at', { ascending: false });
const err = (e, status = 500) => NextResponse.json({ success: false, error: e?.message || String(e) }, { status });

export async function GET() {
  const g = await guard(STAFF);
  if (g.error) return g.error;
  const { data, error } = await list(g.admin, g.user.id);
  if (error) return err(error);
  return NextResponse.json({ success: true, keys: data, role: g.role });
}

export async function POST(req) {
  const g = await guard(STAFF);
  if (g.error) return g.error;
  try {
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || 'Claude Stok').trim().slice(0, 40) || 'Claude Stok';
    const { data: existing, error: le } = await list(g.admin, g.user.id);
    if (le) throw le;
    if (existing.length >= MAX_KEYS) return err(`Maksimum ${MAX_KEYS} key aktif. Batalkan key lama dulu.`, 400);
    const k = newApiKey();
    const { data, error } = await g.admin.from('mcp_api_keys')
      .insert({ marketer_id: g.user.id, created_by: g.user.id, name, key_hash: k.key_hash, key_last4: k.key_last4 })
      .select('id, name, key_last4, created_at, last_used_at').single();
    if (error) throw error;
    return NextResponse.json({ success: true, key: k.key, record: data });
  } catch (e) {
    return err(e);
  }
}

export async function DELETE(req) {
  const g = await guard(STAFF);
  if (g.error) return g.error;
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return err('id diperlukan.', 400);
  const { data, error } = await g.admin.from('mcp_api_keys').update({ revoked_at: new Date().toISOString() })
    .eq('id', id).eq('marketer_id', g.user.id).is('revoked_at', null).select('id');
  if (error) return err(error);
  if (!data?.length) return err('Key tidak dijumpai.', 404);
  return NextResponse.json({ success: true });
}
