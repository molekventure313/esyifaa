import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { draftPending } from '@/lib/fb-comments/server';

// Tugas berjadual (netlify/functions/fb-comments-cron.mjs): jana draf AI untuk komen Facebook baru (mod cadang).
// Dilindungi header x-cron-secret = env CRON_SECRET.
export const maxDuration = 26;
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ success: true, ...(await draftPending(createAdminClient())) });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
