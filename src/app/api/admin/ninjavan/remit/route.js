import { NextResponse } from 'next/server';
import { guard, OWNER } from '@/lib/auth';
import { setCodRemitted } from '@/lib/ninjavan/remit';

// POST { ids: [shipment_id], undo?: bool } — tanda COD parcel Delivered sudah diterima dari NinjaVan (remittance).
// Parcel fighter (akaun NinjaVan HQ): COD diterima HQ → kredit 'cod' (−) dalam lejar fighter; undo → kredit dibuang
// (jika sudah masuk bil → pelarasan + sebaliknya).
export const dynamic = 'force-dynamic';

export async function POST(req) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  const { ids, undo = false } = await req.json().catch(() => ({}));
  if (!Array.isArray(ids) || !ids.length) return NextResponse.json({ success: false, error: 'Tiada parcel dipilih.' }, { status: 400 });

  try {
    const { updated, ledgerErrors } = await setCodRemitted(g.admin, ids, { undo, userId: g.user.id });
    return NextResponse.json({
      success: true, updated: updated.length, fighter_credited: updated.filter(s => s.fighter_id).length,
      ...(ledgerErrors.length ? { warning: `Lejar fighter gagal: ${ledgerErrors.join(' · ')}` } : {}),
    });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
