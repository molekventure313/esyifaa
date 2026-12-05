'use client';

import { useEffect, useState } from 'react';

// Popup detail penuh satu parcel (tab Rekonsiliasi): alamat, order asal, sejarah status + sebab gagal hantar.
const rm = n => (n === null || n === undefined ? '—' : `RM ${(Number(n) || 0).toLocaleString('ms-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtDT = d => (d ? new Date(d).toLocaleString('ms-MY', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const waOf = phone => {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return null;
  return `https://wa.me/${d.startsWith('0') ? `6${d}` : d}`;
};

export default function ParcelDetailModal({ id, onClose, theme }) {
  const { cardBg, subBg, border, text, muted } = theme;
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    setData(null); setErr('');
    fetch(`/api/admin/ninjavan/reconcile/${id}`).then(r => r.json())
      .then(j => { if (!live) return; if (!j.success) throw new Error(j.error || 'Gagal memuatkan detail'); setData(j); })
      .catch(e => live && setErr(e.message));
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sh = data?.shipment;
  const o = data?.order;
  const st = sh?.sent_to;
  const lastReason = data?.events?.find(e => e.reason);

  const section = (title, children) => (
    <div style={{ background: subBg, border, borderRadius: 8, padding: '0.75rem 0.85rem' }}>
      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: muted, marginBottom: '0.45rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{title}</div>
      {children}
    </div>
  );
  const row = (label, value, opts = {}) => (value === null || value === undefined || value === '' ? null : (
    <div style={{ display: 'flex', gap: '0.6rem', fontSize: '0.8rem', padding: '0.18rem 0' }}>
      <div style={{ color: muted, minWidth: 110, flexShrink: 0 }}>{label}</div>
      <div style={{ fontWeight: opts.bold ? 700 : 500, color: opts.color || text, wordBreak: 'break-word', whiteSpace: opts.pre ? 'pre-wrap' : undefined }}>{value}</div>
    </div>
  ));
  const link = (href, label) => <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: '#3B82F6', textDecoration: 'none', fontWeight: 600 }}>{label}</a>;

  const sentAddress = st ? [st.address1, st.address2, st.area, [st.postcode, st.city].filter(Boolean).join(' '), st.state].filter(Boolean).join(', ') : '';
  const missingPostcode = st && !/^\d{5}$/.test(String(st.postcode || '').trim());

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 1rem', overflowY: 'auto' }}>
      <div role="dialog" aria-label="Detail parcel" onClick={e => e.stopPropagation()}
        style={{ background: cardBg, border, borderRadius: 10, width: '100%', maxWidth: 720, color: text, padding: '1rem 1.1rem', boxShadow: '0 20px 50px rgba(0,0,0,0.35)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', marginBottom: '0.8rem' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '1rem' }}>{o?.full_name || st?.name || 'Detail parcel'}</div>
            {sh && <div style={{ fontSize: '0.75rem', color: muted, marginTop: 2 }}>
              <span style={{ fontFamily: 'monospace' }}>{sh.tracking_number || '—'}</span> · {sh.status}
              {sh.tracking_number && <> · {link(`https://www.ninjavan.co/en-my/tracking?id=${encodeURIComponent(sh.tracking_number)}`, 'Jejak di NinjaVan ↗')}</>}
            </div>}
          </div>
          <button onClick={onClose} aria-label="Tutup" style={{ marginLeft: 'auto', border, background: 'transparent', color: text, borderRadius: 6, padding: '0.25rem 0.6rem', cursor: 'pointer', fontSize: '0.85rem' }}>✕</button>
        </div>

        {err && <div style={{ color: '#EF4444', fontSize: '0.85rem' }}>{err}</div>}
        {!data && !err && <div style={{ color: muted, fontSize: '0.85rem', padding: '1rem 0' }}>Memuatkan...</div>}

        {data && (
          <div style={{ display: 'grid', gap: '0.6rem' }}>
            {lastReason && (
              <div style={{ background: '#EF444418', border: '1px solid #EF444466', borderRadius: 8, padding: '0.6rem 0.8rem', fontSize: '0.82rem' }}>
                <b style={{ color: '#EF4444' }}>Sebab terakhir dari NinjaVan:</b> {lastReason.reason}
                <span style={{ color: muted }}> · {lastReason.event} · {fmtDT(lastReason.at)}</span>
              </div>
            )}

            {section('📍 Pelanggan & alamat', <>
              {row('Nama', o?.full_name || st?.name, { bold: true })}
              {row('Telefon', (o?.phone || st?.phone) && <>{o?.phone || st?.phone}{waOf(o?.phone || st?.phone) && <> · {link(waOf(o?.phone || st?.phone), 'WhatsApp ↗')}</>}</>)}
              {row('Alamat (order)', o?.address, { pre: true })}
              {row('Negeri (order)', o?.state)}
              {row('Alamat ke NinjaVan', sentAddress || '— (tiada rekod)', { color: missingPostcode ? '#EF4444' : undefined })}
              {missingPostcode && row('', '⚠️ Poskod tiada / tidak sah dalam alamat yang dihantar', { color: '#EF4444' })}
              {row('Nama/telefon ke NV', st && (st.name !== o?.full_name || st.phone) ? `${st.name}${st.phone ? ` · ${st.phone}` : ''}` : null)}
              {row('Arahan hantar', sh.delivery_instructions && sh.delivery_instructions !== sh.items?.join(', ') && !sh.items?.includes(sh.delivery_instructions) ? sh.delivery_instructions : null)}
            </>)}

            {section('🛒 Order', o ? <>
              {row('Jenis', o.kind === 'fighter' ? '🥊 Order fighter' : `🏢 HQ${o.order_channel ? ` · ${o.order_channel}` : ''}`)}
              {row(o.kind === 'fighter' ? 'Fighter' : 'Marketer', data.seller ? `${data.seller.full_name}${data.seller.marketer_code ? ` (${data.seller.marketer_code})` : ''}` : null)}
              {row('Produk', o.source)}
              {row('Item', sh.items?.length ? sh.items.join(', ') : (Array.isArray(o.items) ? o.items.map(i => `${i.label || i.name || i.sku || ''} ×${i.qty || 1}`).join(', ') : null))}
              {row('Kuantiti', o.qty)}
              {row('Jumlah', o.kind === 'fighter' ? rm(o.amount) : (o.amount_paid !== null && o.amount_paid !== undefined ? rm(o.amount_paid) : null))}
              {row('Bayaran', [o.payment_type?.toUpperCase(), o.payment_status].filter(Boolean).join(' · '))}
              {row('Tarikh order', fmtDT(o.created_at))}
              {row('Masalah / nota', [o.problem, o.notes].filter(Boolean).join('\n'), { pre: true })}
              {row('Ralat NV', o.nv_error, { color: '#EF4444' })}
              {row('Ditanda return', o.returned_at ? fmtDT(o.returned_at) : null)}
            </> : <div style={{ fontSize: '0.8rem', color: muted }}>Order asal tiada (dipadam / parcel ujian)</div>)}

            {section('💰 Bayaran & caj NinjaVan', <>
              {row('COD', sh.cod_amount > 0 ? rm(sh.cod_amount) : 'Tiada (bayar dahulu)')}
              {row('COD diterima', sh.cod_remitted_at ? fmtDT(sh.cod_remitted_at) : sh.cod_amount > 0 ? 'Belum' : null)}
              {row('Caj sebenar', sh.nv_charge_total !== null ? `${rm(sh.nv_charge_total)} (COD fee ${rm(sh.nv_cod_fee)} · pos ${rm(sh.nv_delivery_fee)} · SST ${rm(sh.nv_sst)})` : 'Belum muncul dalam SOA')}
              {row('Bersih NV', sh.nv_net !== null ? rm(sh.nv_net) : null)}
              {row('SOA', sh.nv_charged_at ? `${sh.nv_charged_at}${sh.nv_soa_type ? ` · ${sh.nv_soa_type}` : ''}` : null)}
              {row('Dicipta', fmtDT(sh.created_at))}
              {row('Delivered', sh.delivered_at ? fmtDT(sh.delivered_at) : null)}
              {row('Return', sh.returned_at ? fmtDT(sh.returned_at) : null)}
            </>)}

            {section(`🚚 Sejarah status (${data.events.length})`, data.events.length ? (
              <div style={{ display: 'grid', gap: '0.4rem' }}>
                {data.events.map((e, i) => (
                  <div key={i} style={{ borderLeft: `3px solid ${e.reason ? '#EF4444' : /Delivered/.test(e.status) ? '#10B981' : '#64748B'}`, paddingLeft: '0.6rem', fontSize: '0.78rem' }}>
                    <div><b>{e.event || e.status}</b> <span style={{ color: muted }}>· {fmtDT(e.at)}{e.rts ? ' · perjalanan balik' : ''}</span></div>
                    {e.reason && <div style={{ color: '#EF4444' }}>Sebab: {e.reason}</div>}
                    {(e.signed_by || e.proof.length > 0) && <div style={{ color: muted, fontSize: '0.72rem' }}>
                      {e.signed_by && <>Penerima/rider: {e.signed_by}</>}
                      {e.proof.length > 0 && <> {e.signed_by ? '· ' : ''}Bukti: {e.proof.map((u, k) => <span key={k}>{k ? ', ' : ''}{link(u, `foto ${k + 1}`)}</span>)}</>}
                    </div>}
                  </div>
                ))}
              </div>
            ) : <div style={{ fontSize: '0.8rem', color: muted }}>Tiada event webhook direkod</div>)}

            {data.siblings.length > 0 && section('📦 Parcel lain order ini', data.siblings.map(s => (
              <div key={s.id} style={{ fontSize: '0.78rem', padding: '0.15rem 0' }}>
                <span style={{ fontFamily: 'monospace' }}>{s.tracking_number || '—'}</span> · {s.status} · {fmtDT(s.created_at)}{s.nv_charge_total !== null ? ` · caj ${rm(s.nv_charge_total)}` : ''}
              </div>
            )))}
          </div>
        )}
      </div>
    </div>
  );
}
