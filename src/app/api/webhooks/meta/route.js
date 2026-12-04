import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifySignature, ingestWebhook } from '@/lib/fb-comments/server';

// Webhook Meta (object Page, medan feed) — komen baru di page untuk auto-reply mod cadang.
//  GET  → pengesahan langganan (hub.verify_token = env META_WEBHOOK_VERIFY_TOKEN)
//  POST → peristiwa; disahkan dengan X-Hub-Signature-256 (env META_APP_SECRET)
// Draf AI dijana berasingan oleh cron (/api/cron/fb-comments) supaya webhook jawab pantas.
export const dynamic = 'force-dynamic';
export const maxDuration = 26;

export async function GET(req) {
  const q = new URL(req.url).searchParams;
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (expected && q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === expected) {
    return new Response(q.get('hub.challenge') || '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return new Response('Forbidden', { status: 403 });
}

export async function POST(req) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ success: false, error: 'Tandatangan tidak sah' }, { status: 401 });
  }
  try {
    const result = await ingestWebhook(createAdminClient(), JSON.parse(raw));
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    // 500 → Meta akan cuba hantar semula
    console.error('[webhook meta]', e.message);
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
