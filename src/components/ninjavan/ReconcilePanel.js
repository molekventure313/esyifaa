'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import ParcelDetailModal from './ParcelDetailModal';

// Tab Rekonsiliasi (Pos & COD HQ): setiap parcel sejak mula guna API NinjaVan — status bayaran + caj SEBENAR dari SOA.
const PAYS = [
  { key: 'cod_received', label: 'COD diterima',        color: '#10B981', icon: '✅' },
  { key: 'cod_floating', label: 'COD belum diterima',  color: '#F59E0B', icon: '⏳' },
  { key: 'fpx',          label: 'FPX (bayar dahulu)',  color: '#3B82F6', icon: '💳' },
  { key: 'in_progress',  label: 'Dalam proses',        color: '#64748B', icon: '🚚' },
  { key: 'returned',     label: 'Return',              color: '#8B5CF6', icon: '↩️' },
  { key: 'cancelled',    label: 'Batal / gagal',       color: '#94A3B8', icon: '🚫' },
];
const PAY = Object.fromEntries(PAYS.map(p => [p.key, p]));
const rm = n => (n === null || n === undefined ? '—' : `RM ${(Number(n) || 0).toLocaleString('ms-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtDate = d => (d ? new Date(d).toLocaleDateString('ms-MY', { day: 'numeric', month: 'short', year: '2-digit' }) : '—');
const PAGE = 200;

function toCsv(rows) {
  const head = ['Tracking', 'Nama', 'Telefon', 'Fighter', 'Produk', 'Status NV', 'Status bayaran', 'Dicipta', 'Selesai', 'COD (RM)', 'COD diterima',
    'COD fee', 'Caj pos', 'SST', 'Jumlah caj', 'Bersih NV (Full Net)', 'Anggaran lama', 'Jenis SOA', 'Tarikh caj', 'Isu'];
  const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const d = v => (v ? new Date(v).toISOString().slice(0, 10) : '');
  const lines = rows.map(p => [p.tracking_number, p.name, p.phone, p.fighter || '', p.product, p.status, PAY[p.pay]?.label, d(p.created_at), d(p.finished_at),
    p.cod_amount, d(p.cod_remitted_at), p.cod_fee ?? '', p.delivery_fee ?? '', p.sst ?? '', p.charge_total ?? '', p.net ?? '', p.estimate, p.soa_type || '', p.charged_at || '', p.issues.join('; ')].map(esc).join(','));
  return '﻿' + [head.join(','), ...lines].join('\n');
}

export default function ReconcilePanel({ initialPay = 'all' }) {
  const { showToast } = useToast();
  const [scope, setScope] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pay, setPay] = useState(initialPay);      // all | issues | unpaid_late | <pay key>
  const [charge, setCharge] = useState('all');     // all | charged | uncharged
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [detailId, setDetailId] = useState(null);   // parcel yang dibuka dalam popup detail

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

  const reqRef = useRef(0);   // hanya respons permintaan TERKINI dipapar (tukar skop / tarikh cepat)
  const load = useCallback(async () => {
    const id = ++reqRef.current;
    setLoading(true);
    try {
      const sp = new URLSearchParams({ scope, ...(from ? { from } : {}), ...(to ? { to } : {}) });
      const j = await (await fetch(`/api/admin/ninjavan/reconcile?${sp}`)).json();
      if (id !== reqRef.current) return;
      if (!j.success) throw new Error(j.error || 'Gagal memuatkan rekonsiliasi');
      setData(j);
    } catch (e) { if (id === reqRef.current) showToast(e.message, 'error'); }
    finally { if (id === reqRef.current) setLoading(false); }
  }, [scope, from, to, showToast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setLimit(PAGE); }, [pay, charge, q, scope, from, to]);

  const rows = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.parcels.filter(p =>
      (pay === 'all' || (pay === 'issues' ? p.issues.length > 0 : pay === 'unpaid_late' ? p.unpaid_late : p.pay === pay)) &&
      (charge === 'all' || (charge === 'charged' ? p.charged : !p.charged)) &&
      (!s || [p.tracking_number, p.name, p.phone, p.fighter].some(v => String(v || '').toLowerCase().includes(s))));
  }, [data, pay, charge, q]);

  const closeDetail = useCallback(() => setDetailId(null), []);

  const exportCsv = () => {
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rekonsiliasi-ninjavan-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const chip = (active, onClick, label, color, key) => (
    <button key={key} onClick={onClick} style={{
      padding: '0.35rem 0.75rem', borderRadius: 999, fontSize: '0.75rem', cursor: 'pointer', whiteSpace: 'nowrap',
      border: active ? `1px solid ${color || '#DC2626'}` : border, fontWeight: active ? 700 : 500,
      background: active ? `${color || '#DC2626'}22` : 'transparent', color: text,
    }}>{label}</button>
  );
  const card = (title, value, sub, color) => (
    <div style={{ background: subBg, border, borderRadius: 8, padding: '0.8rem 0.9rem', minWidth: 0 }}>
      <div style={{ fontSize: '0.72rem', color: muted, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: '1.15rem', fontWeight: 800, color: color || text, marginTop: 2 }}>{value}</div>
      {sub && <div style={{ fontSize: '0.7rem', color: muted, marginTop: 2 }}>{sub}</div>}
    </div>
  );
  const input = { padding: '0.35rem 0.5rem', borderRadius: 6, border, background: subBg, color: text, fontSize: '0.78rem' };

  const c = data?.charges;
  const diff = c ? Math.round((c.total - c.estimate_same) * 100) / 100 : 0;

  return (
    <div style={{ background: cardBg, border, borderRadius: 8, padding: '1.1rem 1.25rem', color: text, fontFamily: 'var(--font-inter), -apple-system, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.9rem' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: '1rem' }}>🧾 Rekonsiliasi Parcel NinjaVan</div>
          <div style={{ fontSize: '0.75rem', color: muted, marginTop: 2 }}>
            Setiap parcel sejak mula guna API{data?.first_parcel_at ? ` (${fmtDate(data.first_parcel_at)})` : ''} · caj sebenar dari SOA COD NinjaVan
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {chip(scope === 'all', () => setScope('all'), 'Semua')}
          {chip(scope === 'hq', () => setScope('hq'), '🏢 HQ')}
          {chip(scope === 'fighter', () => setScope('fighter'), '🥊 Fighter')}
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} style={input} title="Parcel dicipta dari" />
          <span style={{ color: muted, fontSize: '0.75rem' }}>–</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} style={input} title="hingga" />
          {(from || to) && chip(false, () => { setFrom(''); setTo(''); }, '✕ Tarikh')}
        </div>
      </div>

      {!data ? <div style={{ color: muted, fontSize: '0.85rem', padding: '1rem 0' }}>{loading ? 'Memuatkan...' : 'Tiada data'}</div> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem', marginBottom: '0.9rem' }}>
            {card('COD diterima dari NinjaVan', rm(data.cod.received), `${data.pays.cod_received.count} parcel · bersih ${rm(data.cod.received_net)}`, '#10B981')}
            {card('COD belum diterima', rm(data.cod.floating), `${data.pays.cod_floating.count} parcel Delivered · ${data.unpaid_late.count} lebih ${data.thresholds.floating_days} hari (${rm(data.unpaid_late.amount)})`, data.unpaid_late.count ? '#DC2626' : '#F59E0B')}
            {card('Caj sebenar NinjaVan', rm(c.total), `${c.charged_count} parcel · pos ${rm(c.delivery_fee)} · COD fee ${rm(c.cod_fee)} · SST ${rm(c.sst)}`, '#EF4444')}
            {card('Beza vs anggaran lama', `${diff > 0 ? '+' : ''}${rm(diff)}`, `anggaran ${rm(c.estimate_same)} (COD RM${data.thresholds.est_cod} / FPX RM${data.thresholds.est_fpx})`, diff > 0 ? '#EF4444' : '#10B981')}
            {card('Purata caj sebenar', `COD ${rm(c.avg_cod)}`, `FPX ${rm(c.avg_fpx)} · Return ${rm(c.avg_returned)}`)}
            {card('Selesai tapi belum dicaj', String(c.uncharged_done), 'menunggu SOA seterusnya', c.uncharged_done ? '#F59E0B' : undefined)}
          </div>

          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
            {chip(pay === 'all', () => setPay('all'), `Semua (${data.total})`)}
            {PAYS.map(p => chip(pay === p.key, () => setPay(p.key), `${p.icon} ${p.label} (${data.pays[p.key].count})`, p.color, p.key))}
            {chip(pay === 'unpaid_late', () => setPay('unpaid_late'), `💸 Belum dibayar > ${data.thresholds.floating_days} hari (${data.unpaid_late.count})`, '#DC2626', 'unpaid_late')}
            {chip(pay === 'issues', () => setPay('issues'), `⚠️ Ada isu (${data.issues_count})`, '#EF4444')}
          </div>
          <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem' }}>
            {chip(charge === 'all', () => setCharge('all'), 'Semua caj')}
            {chip(charge === 'charged', () => setCharge('charged'), 'Dah dicaj')}
            {chip(charge === 'uncharged', () => setCharge('uncharged'), 'Belum dicaj')}
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari tracking / nama / telefon" style={{ ...input, minWidth: 220, marginLeft: 'auto' }} />
            <button onClick={exportCsv} disabled={!rows.length} style={{ padding: '0.38rem 0.8rem', borderRadius: 6, border: 'none', background: '#2563EB', color: '#fff', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}>⬇️ CSV ({rows.length})</button>
            <button onClick={load} disabled={loading} style={{ padding: '0.38rem 0.7rem', borderRadius: 6, border, background: 'transparent', color: text, fontSize: '0.75rem', cursor: 'pointer' }}>{loading ? '...' : '🔄'}</button>
          </div>

          <div style={{ overflowX: 'auto', border, borderRadius: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
              <thead>
                <tr style={{ background: subBg, textAlign: 'left' }}>
                  {['Parcel', 'Pelanggan', 'Status bayaran', 'COD', 'Caj sebenar', 'Bersih NV', 'Anggaran', 'Isu'].map(h =>
                    <th key={h} style={{ padding: '0.5rem 0.6rem', color: muted, fontWeight: 600, whiteSpace: 'nowrap' }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map(p => {
                  const ps = PAY[p.pay];
                  return (
                    <tr key={p.id} style={{ borderTop: border }}>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap' }}>
                        <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>{p.tracking_number || '—'}</div>
                        <div style={{ color: muted, fontSize: '0.68rem' }}>{p.status} · dicipta {fmtDate(p.created_at)}</div>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <button onClick={() => setDetailId(p.id)} title="Lihat detail penuh (alamat, order, sebab gagal)" aria-label={`Lihat detail ${p.name}`}
                            style={{ border, background: 'transparent', borderRadius: 6, padding: '0.1rem 0.35rem', cursor: 'pointer', fontSize: '0.8rem', lineHeight: 1.4, flexShrink: 0 }}>👁️</button>
                          <div style={{ minWidth: 0 }}>
                            <div onClick={() => setDetailId(p.id)} style={{ cursor: 'pointer', fontWeight: 600 }}>{p.name}</div>
                            <div style={{ color: muted, fontSize: '0.68rem' }}>{p.phone}{p.fighter ? ` · 🥊 ${p.fighter}` : ''}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap' }}>
                        <span style={{ color: ps.color, fontWeight: 700 }}>{ps.icon} {ps.label}</span>
                        <div style={{ color: muted, fontSize: '0.68rem' }}>
                          {p.cod_remitted_at ? `diterima ${fmtDate(p.cod_remitted_at)}` : p.finished_at ? `selesai ${fmtDate(p.finished_at)}` : ''}
                        </div>
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap' }}>{p.cod_amount > 0 ? rm(p.cod_amount) : <span style={{ color: muted }}>—</span>}</td>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap' }} title={p.charged ? `COD fee ${rm(p.cod_fee)} · pos ${rm(p.delivery_fee)} · SST ${rm(p.sst)} · ${p.soa_type || ''} · SOA ${p.charged_at || ''}` : 'Belum muncul dalam SOA'}>
                        {p.charged ? <span style={{ fontWeight: 700 }}>{rm(p.charge_total)}</span> : <span style={{ color: muted }}>belum</span>}
                        {p.charged && <div style={{ color: muted, fontSize: '0.68rem' }}>SOA {p.charged_at}</div>}
                      </td>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap', color: p.net < 0 ? '#EF4444' : undefined }}>{p.charged ? rm(p.net) : '—'}</td>
                      <td style={{ padding: '0.45rem 0.6rem', whiteSpace: 'nowrap', color: muted }}>{p.estimate ? rm(p.estimate) : '—'}</td>
                      <td style={{ padding: '0.45rem 0.6rem', color: '#EF4444', fontSize: '0.7rem' }}>{p.issues.join(' · ')}</td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={8} style={{ padding: '1rem', textAlign: 'center', color: muted }}>Tiada parcel</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > limit && (
            <div style={{ textAlign: 'center', marginTop: '0.6rem' }}>
              <button onClick={() => setLimit(l => l + PAGE)} style={{ padding: '0.4rem 1rem', borderRadius: 6, border, background: 'transparent', color: text, fontSize: '0.78rem', cursor: 'pointer' }}>
                Tunjuk lagi ({rows.length - limit} lagi)
              </button>
            </div>
          )}
          <div style={{ fontSize: '0.68rem', color: muted, marginTop: '0.6rem' }}>
            Isu: NinjaVan belum bayar COD &gt; {data.thresholds.floating_days} hari selepas Delivered · selesai &gt; {data.thresholds.charge_late_days} hari tapi caj tiada dalam SOA · caj &gt; RM{data.thresholds.charge_high} · parcel batal tapi dicaj · COD diterima tapi status bukan Delivered.
            Bersih NV = Full Net SOA (negatif = NinjaVan tolak caj dari remit).
          </div>
        </>
      )}
      {detailId && <ParcelDetailModal id={detailId} onClose={closeDetail} theme={{ cardBg, subBg, border, text, muted }} />}
    </div>
  );
}
