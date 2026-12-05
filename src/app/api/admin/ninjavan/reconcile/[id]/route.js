import { NextResponse } from 'next/server';
import { guard, OWNER } from '@/lib/auth';

// GET — detail penuh satu parcel untuk tab Rekonsiliasi: alamat yang dihantar ke NinjaVan, order asal,
// sejarah status (termasuk sebab gagal hantar dari webhook) & parcel lain bagi order yang sama.
export const dynamic = 'force-dynamic';

const exceptionOf = p => p?.delivery_exception || p?.pickup_exception || null;

export async function GET(_req, { params }) {
  const g = await guard(OWNER);
  if (g.error) return g.error;
  const db = g.admin;
  const { id } = await params;
  try {
    const { data: sh, error } = await db.from('ninjavan_shipments')
      .select(`id, submission_id, fighter_order_id, fighter_id, tracking_number, status, event, cod_amount, created_at, delivered_at, returned_at,
        cancelled_at, last_event_at, cod_remitted_at, nv_cod_fee, nv_delivery_fee, nv_sst, nv_charge_total, nv_net, nv_soa_type, nv_charged_at, request_payload`)
      .eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!sh) return NextResponse.json({ success: false, error: 'Parcel tidak dijumpai' }, { status: 404 });

    const rp = sh.request_payload || {};
    const to = rp.to || {};
    const job = rp.parcel_job || {};
    const shipment = {
      ...sh, request_payload: undefined,
      sent_to: {
        name: to.name || '', phone: to.phone_number || '',
        address1: to.address?.address1 || '', address2: to.address?.address2 || '', area: to.address?.area || '',
        city: to.address?.city || '', state: to.address?.state || '', postcode: to.address?.postcode || '',
      },
      delivery_instructions: job.delivery_instructions || '',
      items: (job.items || []).map(i => i.item_description).filter(Boolean),
    };

    // Order asal (HQ / marketer = submissions, fighter = fighter_orders)
    let order = null, seller = null;
    if (sh.fighter_order_id) {
      const { data } = await db.from('fighter_orders')
        .select('id, full_name, phone, address, problem, notes, source, qty, items, amount, payment_type, payment_status, ship_status, created_at, fighter_id')
        .eq('id', sh.fighter_order_id).maybeSingle();
      order = data ? { ...data, kind: 'fighter' } : null;
      const fid = data?.fighter_id || sh.fighter_id;
      if (fid) { const { data: p } = await db.from('profiles').select('full_name, marketer_code').eq('id', fid).maybeSingle(); seller = p; }
    } else if (sh.submission_id) {
      const { data } = await db.from('submissions')
        .select('id, full_name, phone, address, state, problem, notes, source, qty, amount_paid, payment_type, payment_status, order_channel, created_at, returned_at, marketer_id, nv_error')
        .eq('id', sh.submission_id).maybeSingle();
      order = data ? { ...data, kind: 'hq' } : null;
      if (data?.marketer_id) { const { data: p } = await db.from('profiles').select('full_name, marketer_code').eq('id', data.marketer_id).maybeSingle(); seller = p; }
    }

    // Sejarah status webhook — sebab gagal (failure_reason) biasanya terus tunjuk masalah alamat / pelanggan
    let events = [];
    if (sh.tracking_number) {
      const { data } = await db.from('ninjavan_events').select('status, event, event_at, received_at, payload')
        .eq('tracking_number', sh.tracking_number).order('event_at', { ascending: false }).limit(100);
      events = (data || []).map(e => {
        const x = exceptionOf(e.payload);
        return {
          status: e.status, event: e.event, at: e.event_at || e.received_at,
          reason: x?.failure_reason || e.payload?.rts_reason || '', state: x?.state || e.payload?.delivery_information?.state || '',
          rescheduled_date: x?.rescheduled_date || '',
          proof: (x?.proof?.image_uris || e.payload?.delivery_information?.proof?.image_uris || []).slice(0, 6),
          signed_by: (x?.proof || e.payload?.delivery_information?.proof)?.signed_by?.name || '',
          rts: !!e.payload?.is_parcel_on_rts_leg,
        };
      });
    }

    // Parcel lain bagi order sama (hantar semula / diganti)
    const key = sh.fighter_order_id ? 'fighter_order_id' : sh.submission_id ? 'submission_id' : null;
    let siblings = [];
    if (key) {
      const { data } = await db.from('ninjavan_shipments').select('id, tracking_number, status, created_at, nv_charge_total')
        .eq(key, sh[key]).neq('id', sh.id).order('created_at', { ascending: false });
      siblings = data || [];
    }

    return NextResponse.json({ success: true, shipment, order, seller, events, siblings });
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
