import { NextResponse } from 'next/server';
import { guard, OWNER } from '@/lib/auth';
import { listTestimonials, reviewTestimonial } from '@/lib/fb-comments/testimonials';
import { overview, syncPages, updatePage, updateKnowledge, actOnComment, draftPending, redraftAll, backfillPage } from '@/lib/fb-comments/server';

// Auto-reply komen Facebook Page — mod cadang (owner sahaja)
// GET ?tab=pending|done[&account=<id>|none][&page=<id>]   → page + akaun + komen + status setup
// POST { action: 'sync_pages' }                           → tarik page dari token HQ + setiap ejen AI
// POST { action: 'update_page', page_id, enabled?, guide?, marketer_id? }
// POST { action: 'update_knowledge', product, knowledge, link } | { ..., reset: true }   → pengetahuan & link order produk
// GET ?tab=testimonials                                   → testimoni dari komen (calon + diluluskan + ditolak)
// POST { action: 'review_testimonial', id, status?: pending|approved|rejected, product?, summary? }
// POST { action: 'reply'|'hide'|'skip'|'redraft', comment_id, text? }
// POST { action: 'backfill', page_id }                    → tarik komen lama (14 hari) page itu
// POST { action: 'draft_now' }                           → jana draf sekarang (tanpa tunggu cron)
export const dynamic = 'force-dynamic';
export const maxDuration = 26;

const err = e => NextResponse.json({ success: false, error: e.message }, { status: e.status || 500 });

export async function GET(req) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  try {
    const sp = new URL(req.url).searchParams;
    if (sp.get('tab') === 'testimonials') return NextResponse.json({ success: true, ...(await listTestimonials(g.admin)) });
    const tab = sp.get('tab') === 'done' ? 'done' : 'pending';
    return NextResponse.json({ success: true, ...(await overview(g.admin, { tab, account: sp.get('account') || '', page: sp.get('page') || '' })) });
  } catch (e) { return err(e); }
}

export async function POST(req) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  const body = await req.json().catch(() => ({}));
  try {
    switch (body.action) {
      case 'sync_pages': return NextResponse.json({ success: true, ...(await syncPages(g.admin)) });
      case 'update_page': await updatePage(g.admin, String(body.page_id || ''), body); return NextResponse.json({ success: true });
      case 'update_knowledge': await updateKnowledge(g.admin, body); return NextResponse.json({ success: true });
      case 'review_testimonial': await reviewTestimonial(g.admin, { id: body.id, status: body.status, product: body.product, summary: body.summary, userId: g.user.id }); return NextResponse.json({ success: true });
      case 'backfill': return NextResponse.json({ success: true, ...(await backfillPage(g.admin, String(body.page_id || ''), { probe: body.probe })) });
      case 'draft_now': return NextResponse.json({ success: true, ...(await draftPending(g.admin)) });
      case 'redraft_all': return NextResponse.json({ success: true, ...(await redraftAll(g.admin)) });
      case 'redraft': {
        const commentId = String(body.comment_id || '');
        const r = await actOnComment(g.admin, { commentId, action: 'redraft', userId: g.user.id });
        // jana terus draf baru untuk komen ini; jika AI gagal ia kekal 'new' dan dijana oleh larian seterusnya
        const d = await draftPending(g.admin, { commentId }).catch(() => ({ drafted: 0 }));
        return NextResponse.json({ success: true, ...r, drafted: d.drafted || 0 });
      }
      case 'reply': case 'hide': case 'skip':
        return NextResponse.json({ success: true, ...(await actOnComment(g.admin, { commentId: String(body.comment_id || ''), action: body.action, text: body.text, userId: g.user.id })) });
      default: return NextResponse.json({ success: false, error: 'Tindakan tidak sah' }, { status: 400 });
    }
  } catch (e) { return err(e); }
}
