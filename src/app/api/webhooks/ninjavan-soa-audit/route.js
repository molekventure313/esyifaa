import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

// POST — audit berat (timbangan salah NinjaVan): Apps Script hantar SEMUA fail SOA lama dari Gmail.
// Fail HANYA disimpan dalam bucket 'ninjavan-soa' di bawah audit/ — TIDAK diproses sebagai remittance
// (status COD, batch & caj parcel tidak disentuh). Senarai tuntutan dijana dari fail ini + fail SOA biasa.
// Body sama dengan skrip SOA MvFlip: header X-Import-Secret, { file_name, file_base64, gmail_message_id, email_date }.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE = 8 * 1024 * 1024;
const BUCKET = 'ninjavan-soa';

function secretOk(given) {
  if (!given) return false;
  const a = Buffer.from(String(given));
  return [process.env.NINJAVAN_REMIT_INBOX_SECRET, process.env.NV_SOA_IMPORT_SECRET]
    .filter(Boolean)
    .some(exp => { const b = Buffer.from(exp); return a.length === b.length && crypto.timingSafeEqual(a, b); });
}

export async function POST(req) {
  if (!secretOk(req.headers.get('x-inbox-secret') || req.headers.get('x-import-secret'))) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const name = String(body?.file_name || '').trim();
  if (!body?.file_base64 || !name) return NextResponse.json({ success: false, error: 'Tiada fail' }, { status: 400 });
  if (!/\.(xlsx|xls|csv)$/i.test(name)) return NextResponse.json({ success: true, skipped: 'bukan fail Excel/CSV' });
  const buf = Buffer.from(String(body.file_base64), 'base64');
  if (!buf.length || buf.length > MAX_FILE) return NextResponse.json({ success: true, skipped: 'fail kosong / terlalu besar' });

  // Nama ikut hash → fail sama dihantar berulang kali tidak berganda
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const safe = name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').slice(0, 120);
  const path = `audit/${hash}-${safe}`;
  const db = createAdminClient();
  const { error } = await db.storage.from(BUCKET).upload(path, buf, {
    contentType: /\.csv$/i.test(name) ? 'text/csv' : 'application/octet-stream', upsert: false,
  });
  if (error && !/exists|duplicate/i.test(error.message)) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, path, duplicate: !!error });
}
