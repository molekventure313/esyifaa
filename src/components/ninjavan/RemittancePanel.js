'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';

// Panel Remittance COD (HQ owner): batch laporan COD NinjaVan (auto dari Gmail / upload manual) + baris Perlu semak.
const rm = n => `RM ${(Number(n) || 0).toLocaleString('ms-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDateTime = d => d
  ? new Date(d).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  : '—';
const REASON = { mismatch: '⚠️ Amaun beza', not_delivered: '⏳ Belum Delivered dalam sistem' };

export default function RemittancePanel({ onChanged }) {
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(false);
  const fileRef = useRef(null);

  const [isLightMode, setIsLightMode] = useState(false);
  useEffect(() => {
    const check = () => setIsLightMode(document.body.classList.contains('light-mode') || document.documentElement.getAttribute('data-theme') === 'light');
    check();
    const o = new MutationObserver(check);
    o.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => o.disconnect();
  }, []);
  const cardBg = isLightMode ? '#FFFFFF' : '#10131A';
  const subBg = isLightMode ? '#F8FAFC' : '#090A0F';
  const border = isLightMode ? '1px solid #E2E8F0' : '1px solid rgba(255,255,255,0.08)';
  const text = isLightMode ? '#0F172A' : '#F9FAFB';
  const muted = isLightMode ? '#64748B' : '#6B7280';

  const load = useCallback(async () => {
    try {
      const j = await (await fetch('/api/admin/ninjavan/remittances')).json();
      if (j.success) setData(j); else showToast(j.error || 'Gagal muat remittance', 'error');
    } catch (e) { showToast(e.message, 'error'); }
  }, [showToast]);
  useEffect(() => { load(); }, [load]);

  const done = async (res, okMsg) => {
    const j = await res.json().catch(() => ({}));
    if (!j.success) throw new Error(j.error || 'Gagal');
    showToast(typeof okMsg === 'function' ? okMsg(j) : okMsg, j.warning ? 'warning' : 'success');
    await load();
    onChanged?.();
    return j;
  };

  const act = async (key, body, okMsg) => {
    setBusy(key);
    try { await done(await fetch('/api/admin/ninjavan/remittances', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), okMsg); }
    catch (e) { showToast(e.message, 'error'); }
    finally { setBusy(''); }
  };

  const upload = async (file) => {
    if (!file) return;
    setBusy('upload');
    try {
      const fd = new FormData(); fd.append('file', file);
      await done(await fetch('/api/admin/ninjavan/remittances', { method: 'POST', body: fd }), j => j.duplicate
        ? (j.charges_backfilled ? `Fail lama: caj sebenar direkod untuk ${j.shipments_charged} parcel (${rm(j.charge_total)})` : 'Fail ini sudah pernah diproses.')
        : `${j.matched} parcel ditanda diterima (${rm(j.amount_matched)}) · caj ${rm(j.charge_total)} (${j.shipments_charged} parcel) · ${j.review} perlu semak · ${j.unknown} tiada dalam sistem${j.warnings?.length ? ` · ⚠️ ${j.warnings.join(' · ')}` : ''}`);
    } catch (e) { showToast(e.message, 'error'); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  if (!data) return null;
  const btn = (bg, extra = {}) => ({ padding: '0.35rem 0.75rem', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700, background: bg, color: '#fff', ...extra });
  const last = data.batches.find(b => !b.undone_at);
  const noCharges = data.batches.filter(b => !b.undone_at && !b.charges_at).length;

  return (
    <div style={{ background: cardBg, border, borderRadius: 8, padding: '1.1rem 1.25rem', marginBottom: '1rem', color: text, fontFamily: 'var(--font-inter), -apple-system, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: '0.95rem' }}>🏦 Remittance COD — auto dari Gmail</div>
          <div style={{ fontSize: '0.75rem', color: muted, marginTop: 2 }}>
            {last ? <>Batch terakhir: {fmtDateTime(last.created_at)} · {last.source === 'email' ? '📧 email' : '📤 upload'} · {last.matched} parcel ditanda ({rm(last.amount_matched)})</> : 'Belum ada laporan COD diproses.'}
            {noCharges > 0 && <span style={{ color: '#F59E0B' }}> · ⚠️ {noCharges} batch belum ada rekod caj — hantar semula fail (Apps Script esyifaBackfillSoa / upload)</span>}
            {!data.inbox_ready && <span style={{ color: '#F59E0B' }}> · ⚠️ NINJAVAN_REMIT_INBOX_SECRET belum diset — auto Gmail belum aktif</span>}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={e => upload(e.target.files?.[0])} />
          <button onClick={() => fileRef.current?.click()} disabled={!!busy} style={btn('#2563EB')}>{busy === 'upload' ? 'Memproses...' : '📤 Upload fail COD'}</button>
          <button onClick={() => act('recheck', { action: 'recheck' }, j => `${j.rechecked} baris dikemas kini`)} disabled={!!busy} style={btn('#475569')}>🔄 Semak semula</button>
          <button onClick={() => setOpen(o => !o)} style={btn('transparent', { color: text, border })}>{open ? 'Tutup sejarah' : `Sejarah (${data.batches.length})`}</button>
        </div>
      </div>

      {data.review.length > 0 && (
        <div style={{ marginTop: '0.9rem' }}>
          <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#F59E0B', marginBottom: '0.4rem' }}>⚠️ {data.review.length} parcel perlu semak</div>
          <div style={{ border, borderRadius: 8, maxHeight: 320, overflowY: 'auto' }}>
            {data.review.map(l => (
              <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.55rem 0.75rem', borderBottom: border, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{l.name || '—'} <span style={{ color: muted, fontWeight: 400 }}>· {l.tracking_number}</span></div>
                  <div style={{ fontSize: '0.72rem', color: muted }}>{REASON[l.result]} · {l.note || ''} · fail {rm(l.amount)}{l.delivered_on ? ` · hantar ${l.delivered_on}` : ''}</div>
                </div>
                <button disabled={!!busy || !l.shipment_id} onClick={() => act(l.id, { action: 'confirm', line_id: l.id }, 'Ditanda COD diterima')} style={btn('#10B981')} title="Tanda parcel ini COD diterima">✓ Sahkan diterima</button>
                <button disabled={!!busy} onClick={() => act(l.id, { action: 'dismiss', line_id: l.id }, 'Diabaikan')} style={btn('#64748B')}>Abaikan</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {open && (
        <div style={{ marginTop: '0.9rem', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
            <thead>
              <tr style={{ background: subBg, textAlign: 'left' }}>
                {['Masa', 'Sumber', 'Fail', 'Baris', 'Ditanda', 'Dah ada', 'Semak', 'Tiada', 'COD dalam fail', 'Caj NV', 'Bersih (fail)', 'Ditanda RM', ''].map(h => <th key={h} style={{ padding: '0.45rem 0.5rem', color: muted, fontWeight: 600 }}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.batches.map(b => (
                <tr key={b.id} style={{ borderTop: border, opacity: b.undone_at ? 0.5 : 1 }}>
                  <td style={{ padding: '0.45rem 0.5rem', whiteSpace: 'nowrap' }}>{fmtDateTime(b.created_at)}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }} title={b.email_subject || ''}>{b.source === 'email' ? '📧 Email' : '📤 Upload'}</td>
                  <td style={{ padding: '0.45rem 0.5rem', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={(b.headers || []).join(' | ')}>
                    {b.file_name}
                    {b.warnings?.length > 0 && (
                      <div style={{ color: '#F59E0B', fontSize: '0.68rem', whiteSpace: 'normal' }} title={b.warnings.join('\n')}>⚠️ Format SOA berubah: {b.warnings.join(' · ')}</div>
                    )}
                  </td>
                  <td style={{ padding: '0.45rem 0.5rem' }}>{b.rows_total}</td>
                  <td style={{ padding: '0.45rem 0.5rem', color: '#10B981', fontWeight: 700 }}>{b.matched}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }}>{b.already}</td>
                  <td style={{ padding: '0.45rem 0.5rem', color: b.review ? '#F59E0B' : undefined }}>{b.review}</td>
                  <td style={{ padding: '0.45rem 0.5rem', color: muted }}>{b.unknown}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }}>{rm(b.amount_file)}</td>
                  <td style={{ padding: '0.45rem 0.5rem', color: b.charges_at ? undefined : muted }} title="COD fee + caj pos + SST semua parcel dalam fail (termasuk FPX & return)">{b.charges_at ? rm(b.charge_total) : '—'}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }} title="Selepas caj COD, pos & SST (parcel COD dalam fail)">{rm(b.net_total)}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }}>{rm(b.amount_matched)}</td>
                  <td style={{ padding: '0.45rem 0.5rem' }}>
                    {b.undone_at ? <span style={{ color: muted }}>Dibatalkan</span> : (
                      <button disabled={!!busy || !b.matched} onClick={() => { if (confirm(`Batalkan batch ini? ${b.matched} parcel akan kembali "belum diterima".`)) act(b.id, { action: 'undo', remittance_id: b.id }, j => `${j.reverted} parcel dikembalikan`); }}
                        style={btn('#DC2626', { padding: '0.25rem 0.55rem' })}>Undo</button>
                    )}
                  </td>
                </tr>
              ))}
              {!data.batches.length && <tr><td colSpan={13} style={{ padding: '0.75rem', color: muted, textAlign: 'center' }}>Tiada batch lagi.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
