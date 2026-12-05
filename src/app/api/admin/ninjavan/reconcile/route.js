import { NextResponse } from 'next/server';
import { guard, OWNER } from '@/lib/auth';
import { buildReconciliation } from '@/lib/ninjavan/reconcile';

// GET ?scope=all|hq|fighter&from=YYYY-MM-DD&to=YYYY-MM-DD — rekonsiliasi parcel NinjaVan (status bayaran + caj sebenar SOA).
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  const sp = new URL(req.url).searchParams;
  try {
    const scope = ['hq', 'fighter'].includes(sp.get('scope')) ? sp.get('scope') : 'all';
    const out = await buildReconciliation(g.admin, { scope, from: sp.get('from'), to: sp.get('to') });
    return NextResponse.json({ success: true, ...out });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
