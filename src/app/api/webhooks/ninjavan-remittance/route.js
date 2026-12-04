import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ingestRemittance } from '@/lib/ninjavan/remit';

// POST — dipanggil Google Apps Script (Gmail pemilik) bila email SOA COD NinjaVan masuk.
// Dua format diterima (akaun NinjaVan dikongsi dengan MvFlip — tracking bukan E-Syifa dikira 'unknown' & diabaikan):
//   A) Skrip E-Syifa asal  — header x-inbox-secret, body { message_id, subject, from, date, files: [{ name, base64 }] }
//   B) Skrip SOA MvFlip (IMPORT_URL_2) — header X-Import-Secret, body { file_name, file_base64, gmail_message_id }
// Secret: NINJAVAN_REMIT_INBOX_SECRET (atau NV_SOA_IMPORT_SECRET). Fail sama (hash) tidak diproses dua kali → 200 duplicate.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_FILE = 8 * 1024 * 1024;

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
  const files = Array.isArray(body?.files) ? body.files
    : body?.file_base64 ? [{ name: body.file_name || 'soa.xlsx', base64: body.file_base64 }] : [];
  if (!files.length) return NextResponse.json({ success: false, error: 'Tiada fail' }, { status: 400 });
  const messageId = body.message_id || body.gmail_message_id || null;

  const db = createAdminClient();
  const results = [];
  for (const f of files.slice(0, 10)) {
    const name = String(f?.name || 'fail');
    try {
      if (!/\.(xlsx|xls|csv)$/i.test(name)) { results.push({ name, skipped: 'bukan fail Excel/CSV' }); continue; }
      const buf = Buffer.from(String(f.base64 || ''), 'base64');
      if (!buf.length || buf.length > MAX_FILE) { results.push({ name, skipped: 'fail kosong / terlalu besar' }); continue; }
      const r = await ingestRemittance(db, buf, {
        source: 'email', fileName: name, messageId, subject: body.subject || null,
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
