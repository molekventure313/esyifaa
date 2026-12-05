'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import { PRODUCTS, DIGITAL_AD } from '@/lib/products';

// Komen Facebook (HQ owner) — mod cadang: AI draf jawapan, HQ lulus / edit / hide / langkau sebelum dihantar.
const API = '/api/admin/fb-comments';
const MAX_REPLY = 600;
const fmtDateTime = d => d
  ? new Date(d).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  : '—';
const ACTION_LABEL = { reply: '💬 Cadang jawab', hide: '🙈 Cadang hide', skip: '⏭️ Cadang langkau' };
const STATUS_LABEL = { sent: '✅ Dijawab', hidden: '🙈 Di-hide', skipped: '⏭️ Dilangkau' };
const PRODUCT_OPTIONS = [...PRODUCTS, DIGITAL_AD];

export default function FbCommentsPanel() {
  const { showToast } = useToast();
  const [tab, setTab] = useState('pending');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [edits, setEdits] = useState({});     // comment_id → teks jawapan yang diedit
  const [guides, setGuides] = useState({});   // page_id → panduan yang diedit
  const [fAccount, setFAccount] = useState('');   // tapis komen: id akaun | 'none' | '' (semua)
  const [fPage, setFPage] = useState('');
  const seq = useRef(0);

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
  const muted = isLightMode ? '#64748B' : '#9CA3AF';

  const load = useCallback(async (which = tab) => {
    try {
      const qs = new URLSearchParams({ tab: which === 'done' ? 'done' : 'pending' });
      if (fPage) qs.set('page', fPage); else if (fAccount) qs.set('account', fAccount);
      const mine = ++seq.current;
      const j = await (await fetch(`${API}?${qs}`)).json();
      if (mine !== seq.current) return;   // jawapan lama (tab / tapisan dah bertukar) — abaikan
      if (j.success) setData(j); else showToast(j.error || 'Gagal muat komen', 'error');
    } catch (e) { showToast(e.message, 'error'); }
  }, [tab, fAccount, fPage, showToast]);
  // Tukar tab / tapisan: kosongkan senarai dulu supaya komen tab lama tak dipaparkan dengan butang tab baru
  useEffect(() => { setData(d => (d ? { ...d, comments: [] } : d)); load(); }, [load]);

  const post = async (key, body, okMsg) => {
    setBusy(key);
    try {
      const j = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json().catch(() => ({}));
      if (!j.success) throw new Error(j.error || 'Gagal');
      if (okMsg) showToast(typeof okMsg === 'function' ? okMsg(j) : okMsg, 'success');
      await load();
      return j;
    } catch (e) { showToast(e.message, 'error'); await load(); return null; }
    finally { setBusy(''); }
  };

  const btn = (bg, disabled) => ({
    padding: '0.4rem 0.8rem', borderRadius: 6, border: 'none', fontSize: '0.78rem', fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, background: bg, color: '#fff',
  });
  const ghost = disabled => ({ ...btn('transparent', disabled), color: text, border });
  const tabBtn = (value, label) => (
    <button key={value} onClick={() => setTab(value)} style={{
      padding: '0.4rem 0.9rem', borderRadius: 6, fontSize: '0.8rem', cursor: 'pointer', border: 'none', marginRight: '0.35rem',
      fontWeight: tab === value ? 700 : 500, background: tab === value ? '#DC2626' : 'rgba(148,163,184,0.15)', color: tab === value ? '#fff' : text,
    }}>{label}</button>
  );
  const card = { background: cardBg, border, borderRadius: 10, padding: '1rem', marginBottom: '0.75rem', color: text };

  const pages = data?.pages || [];
  const pageName = id => pages.find(p => p.page_id === id)?.name || id;
  const accounts = data?.accounts || [];
  const accLabel = a => `${a.kind === 'hq' ? '🏢' : '🤖'} ${a.name}`;
  const pageAccount = id => accounts.find(a => a.id === pages.find(p => p.page_id === id)?.marketer_id);
  const selectStyle = { background: subBg, color: text, border, borderRadius: 6, padding: '0.3rem 0.5rem', fontSize: '0.78rem' };
  // Page dikumpul ikut akaun (HQ, ejen AI, kemudian yang belum ditetapkan)
  const groups = [
    ...accounts.map(a => ({ key: a.id, label: accLabel(a), pages: pages.filter(p => p.marketer_id === a.id) })),
    { key: 'none', label: 'Belum ditetapkan akaun', pages: pages.filter(p => !accounts.some(a => a.id === p.marketer_id)) },
  ].filter(g => g.pages.length);
  const filterPages = fAccount ? pages.filter(p => (fAccount === 'none' ? !p.marketer_id : p.marketer_id === fAccount)) : pages;
  const setup = data?.setup;
  const missingEnv = setup ? [!setup.app_secret && 'META_APP_SECRET', !setup.verify_token && 'META_WEBHOOK_VERIFY_TOKEN', !setup.ai && 'ANTHROPIC_API_KEY'].filter(Boolean) : [];

  const renderComment = c => {
    const draft = edits[c.comment_id] ?? c.draft_reply ?? '';
    const k = c.comment_id;
    const working = busy.endsWith(k);
    return (
      <div key={k} style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.75rem', color: muted }}>
          <span>
            {pageAccount(c.page_id) && (
              <span style={{ fontWeight: 700, color: text, background: 'rgba(148,163,184,0.18)', borderRadius: 4, padding: '0.05rem 0.4rem', marginRight: '0.4rem' }}>{accLabel(pageAccount(c.page_id))}</span>
            )}
            {pageName(c.page_id)} · {fmtDateTime(c.commented_at)}{c.parent_id ? ' · balasan kepada komen lain' : ''}
          </span>
          <a href={c.permalink || `https://www.facebook.com/${c.comment_id}`} target="_blank" rel="noreferrer" style={{ color: '#3B82F6' }}>Buka di Facebook ↗</a>
        </div>
        {c.post_message && (
          <div style={{ fontSize: '0.72rem', color: muted, marginTop: '0.4rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Post: {c.post_message}
          </div>
        )}
        <div style={{ background: subBg, border, borderRadius: 8, padding: '0.6rem 0.75rem', margin: '0.5rem 0', fontSize: '0.88rem', overflowWrap: 'anywhere' }}>
          <strong>{c.from_name || 'Pengguna'}</strong>: {c.message}
        </div>

        {tab === 'done' ? (
          <div style={{ fontSize: '0.8rem' }}>
            <span style={{ fontWeight: 700 }}>{STATUS_LABEL[c.status] || c.status}</span>
            <span style={{ color: muted }}> · {fmtDateTime(c.acted_at)}</span>
            {c.final_reply && <div style={{ marginTop: '0.35rem', overflowWrap: 'anywhere' }}>↳ {c.final_reply}</div>}
            {c.error && <div style={{ marginTop: '0.35rem', color: muted }}>{c.error}</div>}
          </div>
        ) : c.status === 'new' ? (
          <div style={{ fontSize: '0.8rem', color: muted }}>
            ⏳ Menunggu draf AI (sehingga 5 minit).{' '}
            <button style={ghost(!!busy)} disabled={!!busy} onClick={() => post(`skip${k}`, { action: 'skip', comment_id: k }, 'Dilangkau')}>Langkau</button>
          </div>
        ) : (
          <>
            <div style={{ fontSize: '0.75rem', color: muted, marginBottom: '0.35rem' }}>
              <strong style={{ color: text }}>{ACTION_LABEL[c.draft_action] || 'Tiada draf'}</strong>
              {c.draft_reason ? ` — ${c.draft_reason}` : ''}
            </div>
            {c.status === 'failed' && c.error && (
              <div style={{ fontSize: '0.78rem', color: '#DC2626', marginBottom: '0.35rem', overflowWrap: 'anywhere' }}>⚠️ {c.error}</div>
            )}
            <textarea
              value={draft} maxLength={MAX_REPLY} rows={3}
              onChange={e => setEdits(s => ({ ...s, [k]: e.target.value }))}
              placeholder="Tulis jawapan di sini…"
              style={{ width: '100%', boxSizing: 'border-box', background: subBg, color: text, border, borderRadius: 8, padding: '0.55rem 0.7rem', fontSize: '0.85rem', fontFamily: 'inherit', resize: 'vertical' }}
            />
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem', alignItems: 'center' }}>
              <button style={btn('#16A34A', working || !draft.trim())} disabled={working || !draft.trim()}
                onClick={() => post(`reply${k}`, { action: 'reply', comment_id: k, text: draft }, j => (j.existing ? 'Balasan sudah ada di Facebook — tidak dihantar lagi' : 'Jawapan dihantar ke Facebook'))}>
                {busy === `reply${k}` ? 'Menghantar…' : 'Lulus & hantar'}
              </button>
              <button style={btn('#B45309', working)} disabled={working}
                onClick={() => post(`hide${k}`, { action: 'hide', comment_id: k }, 'Komen di-hide')}>Hide komen</button>
              <button style={ghost(working)} disabled={working}
                onClick={() => post(`skip${k}`, { action: 'skip', comment_id: k }, 'Dilangkau')}>Langkau</button>
              <button style={ghost(working)} disabled={working}
                onClick={() => { setEdits(s => { const n = { ...s }; delete n[k]; return n; }); post(`redraft${k}`, { action: 'redraft', comment_id: k }, 'Draf akan dijana semula'); }}>Draf semula</button>
              <span style={{ marginLeft: 'auto', fontSize: '0.7rem', color: muted }}>{draft.length}/{MAX_REPLY}</span>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderPage = p => {
    const guide = guides[p.page_id] ?? p.guide ?? '';
    const dirty = guide !== (p.guide ?? '');
    return (
      <div key={p.page_id} style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 700 }}>{p.name || p.page_id}</div>
            <div style={{ fontSize: '0.72rem', color: muted }}>ID {p.page_id}{p.subscribed_at ? ` · dilanggan ${fmtDateTime(p.subscribed_at)}` : ''}</div>
          </div>
          <button style={btn(p.enabled ? '#16A34A' : '#6B7280', !!busy)} disabled={!!busy}
            onClick={() => post(`toggle${p.page_id}`, { action: 'update_page', page_id: p.page_id, enabled: !p.enabled }, p.enabled ? 'Page dimatikan' : 'Page dihidupkan — komen baru akan masuk')}>
            {p.enabled ? '● Hidup' : '○ Mati'}
          </button>
        </div>
        {p.status_message && <div style={{ fontSize: '0.78rem', color: '#DC2626', marginTop: '0.4rem', overflowWrap: 'anywhere' }}>⚠️ {p.status_message}</div>}
        <div style={{ marginTop: '0.6rem', fontSize: '0.78rem', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          <label style={{ color: muted }}>Akaun{' '}
            <select value={p.marketer_id || ''} disabled={!!busy}
              onChange={e => post(`account${p.page_id}`, { action: 'update_page', page_id: p.page_id, marketer_id: e.target.value || null }, 'Akaun page dikemas kini')}
              style={selectStyle}>
              <option value="">— belum ditetapkan —</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
            </select>
          </label>
          <label style={{ color: muted }}>Produk utama page{' '}
            <select value={p.product || ''} disabled={!!busy}
              onChange={e => post(`product${p.page_id}`, { action: 'update_page', page_id: p.page_id, product: e.target.value }, 'Produk dikemas kini')}
              style={selectStyle}>
              <option value="">— tiada —</option>
              {PRODUCT_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
        </div>
        <div style={{ marginTop: '0.6rem' }}>
          <div style={{ fontSize: '0.78rem', color: muted, marginBottom: '0.3rem' }}>
            Panduan jawapan (harga, pautan order, pos, promosi, nada). AI hanya guna maklumat di sini — tanpa panduan, AI tak akan sebut harga atau pautan.
          </div>
          <textarea value={guide} rows={5} maxLength={4000}
            onChange={e => setGuides(s => ({ ...s, [p.page_id]: e.target.value }))}
            placeholder={'Contoh:\nSabun Garam: Beli 1 Free 1 RM__, free pos. Order di https://…\nCOD ada. Pos 2–4 hari bekerja.'}
            style={{ width: '100%', boxSizing: 'border-box', background: subBg, color: text, border, borderRadius: 8, padding: '0.55rem 0.7rem', fontSize: '0.82rem', fontFamily: 'inherit', resize: 'vertical' }}
          />
          <button style={{ ...btn('#2563EB', !dirty || !!busy), marginTop: '0.4rem' }} disabled={!dirty || !!busy}
            onClick={() => post(`guide${p.page_id}`, { action: 'update_page', page_id: p.page_id, guide }, 'Panduan disimpan')}>Simpan panduan</button>
        </div>
        <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: border, display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <button style={ghost(!p.enabled || !!busy)} disabled={!p.enabled || !!busy}
            onClick={() => post(`backfill${p.page_id}`, { action: 'backfill', page_id: p.page_id }, j =>
              `${j.added} komen lama ditambah ke Menunggu · ${j.already_replied} dah berjawab${j.truncated ? ' · had 200 dicapai, tekan lagi selepas selesai' : ''}${j.errors?.length ? ` · ⚠️ ${j.errors.join(' · ')}` : ''}`)}>
            {busy === `backfill${p.page_id}` ? 'Menarik…' : '📥 Tarik komen lama (14 hari)'}
          </button>
          <span style={{ fontSize: '0.72rem', color: muted }}>
            {p.enabled ? 'Komen post & ads yang belum dibalas masuk ke tab Menunggu. Isi panduan dulu supaya draf tepat.' : 'Hidupkan page dulu.'}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div style={{ color: text, maxWidth: 860 }}>
      <h1 style={{ fontSize: '1.3rem', fontWeight: 700, margin: '0 0 0.25rem' }}>💬 Komen Facebook</h1>
      <p style={{ fontSize: '0.82rem', color: muted, margin: '0 0 1rem' }}>
        Mod cadang — AI drafkan jawapan untuk setiap komen baru; tiada apa dihantar ke Facebook sehingga anda luluskan.
      </p>

      {missingEnv.length > 0 && (
        <div style={{ ...card, borderColor: '#DC2626' }}>
          ⚠️ Env belum ditetapkan di Netlify: <strong>{missingEnv.join(', ')}</strong>. Komen tak akan masuk / draf tak akan dijana selagi ini tiada.
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.9rem' }}>
        <div>
          {tabBtn('pending', `Menunggu${data ? ` (${data.pending_count})` : ''}`)}
          {tabBtn('done', 'Selesai')}
          {tabBtn('pages', `Tetapan page${data ? ` (${pages.filter(p => p.enabled).length}/${pages.length})` : ''}`)}
        </div>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          {tab === 'pending' && (
            <button style={ghost(!!busy)} disabled={!!busy}
              onClick={() => post('draft', { action: 'draft_now' }, j => j.drafted ? `${j.drafted} draf dijana` : (j.error || 'Tiada komen baru untuk didraf'))}>
              {busy === 'draft' ? 'Menjana…' : '✨ Jana draf sekarang'}
            </button>
          )}
          {tab === 'pages' && (
            <button style={btn('#2563EB', !!busy)} disabled={!!busy}
              onClick={() => post('sync', { action: 'sync_pages' }, j => `${j.synced} page disync · ${(j.accounts || []).map(a =>
                `${a.name}: ${a.error ? `⚠️ ${a.error}` : `${a.pages} page${a.missing_permissions?.length ? ` (token tiada ${a.missing_permissions.join(', ')})` : ''}`}`).join(' · ')}`)}>
              {busy === 'sync' ? 'Sync…' : '🔄 Sync page'}
            </button>
          )}
          <button style={ghost(!!busy)} disabled={!!busy} onClick={() => load()}>Muat semula</button>
        </div>
      </div>

      {data && tab !== 'pages' && pages.length > 0 && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.9rem', fontSize: '0.78rem', color: muted }}>
          Papar:
          <select aria-label="Tapis ikut akaun" value={fAccount} onChange={e => { setFAccount(e.target.value); setFPage(''); }} style={selectStyle}>
            <option value="">Semua akaun</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
            <option value="none">Belum ditetapkan akaun</option>
          </select>
          <select aria-label="Tapis ikut page" value={fPage} onChange={e => setFPage(e.target.value)} style={selectStyle}>
            <option value="">Semua page</option>
            {filterPages.map(p => <option key={p.page_id} value={p.page_id}>{p.name || p.page_id}</option>)}
          </select>
        </div>
      )}

      {!data ? <div style={{ color: muted, fontSize: '0.85rem' }}>Memuatkan…</div>
        : tab === 'pages' ? (
          pages.length ? groups.map(g => (
            <div key={g.key}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, margin: '1rem 0 0.5rem' }}>{g.label} <span style={{ color: muted, fontWeight: 500 }}>· {g.pages.length} page</span></div>
              {g.pages.map(renderPage)}
            </div>
          ))
            : <div style={card}>Belum ada page. Tekan <strong>Sync page</strong> untuk tarik semua page yang token HQ dan ejen AI boleh akses.</div>
        ) : data.comments.length ? data.comments.map(renderComment)
          : (
            <div style={card}>
              {tab === 'done' ? 'Belum ada komen yang diselesaikan.'
                : (fAccount || fPage) ? 'Tiada komen menunggu untuk tapisan ini.'
                : pages.some(p => p.enabled) ? 'Tiada komen menunggu. 🎉'
                  : 'Tiada page dihidupkan lagi — buka tab Tetapan page, Sync page, kemudian hidupkan page yang anda mahu.'}
            </div>
          )}
    </div>
  );
}
