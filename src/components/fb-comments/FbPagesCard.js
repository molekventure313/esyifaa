'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useLightMode, theme, btn } from '@/components/dashboard/AdsHub';

// Ads Hub (owner): semua Facebook Page HQ + ejen AI dalam satu senarai — tetapkan akaun yang guna setiap page
// dan hidupkan auto-reply komen. Panduan jawapan & komen: /dashboard/admin/komen-fb.
const API = '/api/admin/fb-comments';

export default function FbPagesCard({ onClose }) {
  const t = theme(useLightMode());
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [all, setAll] = useState(false);   // false = hanya page HQ & ejen AI

  const load = useCallback(async () => {
    const j = await fetch(`${API}?tab=pending`).then(r => r.json()).catch(() => ({ success: false, error: 'Gagal hubungi server.' }));
    if (j.success) setData(j); else setMsg(j.error || 'Gagal muat page.');
  }, []);
  useEffect(() => { load(); }, [load]);

  const post = async (key, body, ok) => {
    setBusy(key); setMsg('');
    const j = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json()).catch(() => ({ success: false, error: 'Gagal hubungi server.' }));
    setBusy('');
    setMsg(j.success ? (typeof ok === 'function' ? ok(j) : ok) : `⚠️ ${j.error || 'Gagal'}`);
    await load();
  };

  const pages = data?.pages || [];
  const accounts = data?.accounts || [];
  const accLabel = a => `${a.kind === 'hq' ? '🏢' : '🤖'} ${a.name}`;
  const rank = p => { const i = accounts.findIndex(a => a.id === p.marketer_id); return i < 0 ? accounts.length : i; };
  const sorted = [...pages].sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
  const others = sorted.filter(p => !p.marketer_id).length;
  const shown = all ? sorted : sorted.filter(p => p.marketer_id);
  const field = { padding: '0.35rem 0.5rem', borderRadius: 6, border: t.border, background: t.headBg, color: t.text, fontSize: '0.8rem', fontFamily: t.ff, maxWidth: '100%' };
  const noToken = accounts.filter(a => !a.has_token);

  return (
    <div style={{ padding: '1rem 1.25rem', borderRadius: 8, background: t.cardBg, border: t.border, fontFamily: t.ff, color: t.text }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <div style={{ fontWeight: 800 }}>📄 Facebook Page · HQ & ejen AI</div>
          <div style={{ fontSize: '0.78rem', color: t.text2, marginTop: 2, maxWidth: 640 }}>
            Page yang HQ dan ejen AI guna. Tetapkan akaun setiap page dan hidupkan auto-reply komen; page lain yang token nampak (cth page marketer) disorok sehingga anda tambah.
            Komen semua page yang hidup masuk ke satu senarai di <Link href="/dashboard/admin/komen-fb" style={{ color: t.accent }}>💬 Komen Facebook</Link> — panduan jawapan setiap page pun di sana.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button style={btn(t, true)} disabled={!!busy}
            onClick={() => post('sync', { action: 'sync_pages' }, j => `${j.synced} page disync · ${(j.accounts || []).map(a =>
              `${a.name}: ${a.error ? `⚠️ ${a.error}` : `${a.pages} page${a.missing_permissions?.length ? ` (token tiada ${a.missing_permissions.join(', ')})` : ''}`}`).join(' · ')}`)}>
            {busy === 'sync' ? 'Sync…' : '🔄 Sync page'}
          </button>
          {onClose && <button style={btn(t)} onClick={onClose}>Tutup</button>}
        </div>
      </div>

      {msg && <div style={{ fontSize: '0.8rem', color: msg.startsWith('⚠️') ? t.bad : t.good, marginBottom: 10, overflowWrap: 'anywhere' }}>{msg}</div>}
      {noToken.length > 0 && (
        <div style={{ fontSize: '0.78rem', color: t.warn, marginBottom: 10 }}>
          Tiada token Meta: {noToken.map(a => a.name).join(', ')} — page akaun ini hanya muncul jika token akaun lain ada akses kepadanya.
        </div>
      )}

      {!data ? <div style={{ fontSize: '0.82rem', color: t.text2 }}>{msg ? '' : 'Memuatkan…'}</div>
        : !pages.length ? <div style={{ fontSize: '0.82rem', color: t.text2 }}>Belum ada page. Tekan <strong>Sync page</strong>.</div>
          : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: t.headBg, color: t.text2, textAlign: 'left' }}>
                    <th style={{ padding: '0.5rem 0.6rem', fontWeight: 700 }}>Page</th>
                    <th style={{ padding: '0.5rem 0.6rem', fontWeight: 700 }}>Akaun yang guna</th>
                    <th style={{ padding: '0.5rem 0.6rem', fontWeight: 700 }}>Auto-reply komen</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(p => (
                    <tr key={p.page_id} style={{ borderTop: t.rowBorder }}>
                      <td style={{ padding: '0.5rem 0.6rem' }}>
                        <div style={{ fontWeight: 600 }}>{p.name || p.page_id}</div>
                        <div style={{ fontSize: '0.7rem', color: t.muted }}>ID {p.page_id}</div>
                        {p.status_message && <div style={{ fontSize: '0.72rem', color: t.bad, overflowWrap: 'anywhere' }}>⚠️ {p.status_message}</div>}
                      </td>
                      <td style={{ padding: '0.5rem 0.6rem' }}>
                        <select aria-label={`Akaun untuk ${p.name || p.page_id}`} value={p.marketer_id || ''} disabled={!!busy} style={field}
                          onChange={e => post(`acc${p.page_id}`, { action: 'update_page', page_id: p.page_id, marketer_id: e.target.value || null }, 'Akaun page dikemas kini.')}>
                          <option value="">{p.marketer_id ? '— keluarkan dari senarai —' : '— pilih akaun —'}</option>
                          {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: '0.5rem 0.6rem' }}>
                        <button disabled={!!busy} style={{ ...btn(t, p.enabled), opacity: busy ? 0.6 : 1 }}
                          onClick={() => post(`tog${p.page_id}`, { action: 'update_page', page_id: p.page_id, enabled: !p.enabled }, p.enabled ? 'Auto-reply komen dimatikan.' : 'Auto-reply komen dihidupkan — komen baru akan masuk.')}>
                          {busy === `tog${p.page_id}` ? '…' : p.enabled ? '● Hidup' : '○ Mati'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      {data && others > 0 && (
        <div style={{ marginTop: 10 }}>
          <button style={btn(t)} aria-expanded={all} onClick={() => setAll(v => !v)}>
            {all ? '− Sorok page lain' : `＋ Tambah page (${others} page lain)`}
          </button>
          {!all && !shown.length && <span style={{ fontSize: '0.78rem', color: t.text2, marginLeft: 10 }}>Belum ada page ditetapkan — tambah page yang HQ / ejen AI guna.</span>}
        </div>
      )}
    </div>
  );
}
