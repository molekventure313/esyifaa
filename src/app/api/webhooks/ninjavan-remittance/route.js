import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ingestRemittance } from '@/lib/ninjavan/remit';

// POST — dipanggil Google Apps Script (Gmail pemilik) bila email laporan COD NinjaVan masuk.
// Header: x-inbox-secret = NINJAVAN_REMIT_INBOX_SECRET
// Body JSON: { message_id, subject, from, date, files: [{ name, base64 }] }
// Setiap fail diproses berasingan; fail yang sama (hash) tidak diproses dua kali.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE = 8 * 1024 * 1024;

function secretOk(given) {
  const expected = process.env.NINJAVAN_REMIT_INBOX_SECRET || '';
  if (!expected || !given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req) {
  if (!secretOk(req.headers.get('x-inbox-secret'))) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const files = Array.isArray(body?.files) ? body.files : [];
  if (!files.length) return NextResponse.json({ success: false, error: 'Tiada fail' }, { status: 400 });

  const db = createAdminClient();
  const results = [];
  for (const f of files.slice(0, 10)) {
    const name = String(f?.name || 'fail');
    try {
      if (!/\.(xlsx|xls|csv)$/i.test(name)) { results.push({ name, skipped: 'bukan fail Excel/CSV' }); continue; }
      const buf = Buffer.from(String(f.base64 || ''), 'base64');
      if (!buf.length || buf.length > MAX_FILE) { results.push({ name, skipped: 'fail kosong / terlalu besar' }); continue; }
      const r = await ingestRemittance(db, buf, {
        source: 'email', fileName: name, messageId: body.message_id || null, subject: body.subject || null,
        from: body.from || null, emailDate: body.date || null,
      });
      results.push({ name, ...r });
    } catch (e) {
      console.error('[ninjavan-remittance] gagal:', name, e.message);
      results.push({ name, error: e.message });
    }
  }
  const failed = results.some(r => r.error);
  return NextResponse.json({ success: !failed, results }, { status: failed ? 500 : 200 });
}
