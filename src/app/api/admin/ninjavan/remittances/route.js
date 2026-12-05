import { NextResponse } from 'next/server';
import { guard, OWNER } from '@/lib/auth';
import { ingestRemittance, remittanceOverview, resolveLine, undoRemittance, recheckOpenLines, recomputeAllCharges } from '@/lib/ninjavan/remit';

// Remittance COD NinjaVan (owner sahaja)
// GET                                         → senarai batch + baris Perlu semak
// POST multipart { file }                     → upload manual fail laporan COD (sandaran kepada auto Gmail)
// POST JSON { action: 'confirm'|'dismiss', line_id } · { action: 'undo', remittance_id } · { action: 'recheck' }
// POST JSON { action: 'recompute', fighter_only? } → kira semula caj sebenar parcel (+ lejar pos fighter)
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  try {
    return NextResponse.json({ success: true, ...(await remittanceOverview(g.admin)), inbox_ready: !!process.env.NINJAVAN_REMIT_INBOX_SECRET });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}

export async function POST(req) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  try {
    if ((req.headers.get('content-type') || '').includes('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string') return NextResponse.json({ success: false, error: 'Tiada fail' }, { status: 400 });
      if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return NextResponse.json({ success: false, error: 'Fail mesti .xlsx, .xls atau .csv' }, { status: 400 });
      const buf = Buffer.from(await file.arrayBuffer());
      const r = await ingestRemittance(g.admin, buf, { source: 'upload', fileName: file.name, userId: g.user.id });
      return NextResponse.json({ success: true, ...r });
    }
    const { action, line_id, remittance_id, fighter_only } = await req.json().catch(() => ({}));
    if (action === 'confirm' || action === 'dismiss') {
      await resolveLine(g.admin, line_id, action, g.user.id);
      return NextResponse.json({ success: true });
    }
    if (action === 'undo') return NextResponse.json({ success: true, ...(await undoRemittance(g.admin, remittance_id, g.user.id)) });
    if (action === 'recompute') return NextResponse.json({ success: true, updated: await recomputeAllCharges(g.admin, { fighterOnly: !!fighter_only }) });
    if (action === 'recheck') return NextResponse.json({ success: true, rechecked: await recheckOpenLines(g.admin, { userId: g.user.id }) });
    return NextResponse.json({ success: false, error: 'Tindakan tidak sah' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 400 });
  }
}
