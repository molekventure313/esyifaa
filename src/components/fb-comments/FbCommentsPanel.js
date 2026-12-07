'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';

// Komen Facebook (HQ owner) — mod cadang: AI draf jawapan, HQ lulus / edit / hide / langkau sebelum dihantar.
const API = '/api/admin/fb-comments';
const MAX_REPLY = 900;
const fmtDateTime = d => d
  ? new Date(d).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  : '—';
const ACTION_LABEL = { reply: '💬 Cadang jawab', hide: '🙈 Cadang hide', skip: '⏭️ Cadang langkau' };
const STATUS_LABEL = { sent: '✅ Dijawab', hidden: '🙈 Di-hide', skipped: '⏭️ Dilangkau' };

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
  const [sel, setSel] = useState({});         // comment_id → ditanda untuk lulus pukal
  const [bulk, setBulk] = useState(null);     // { done, total } semasa hantar pukal
  const [pulled, setPulled] = useState(null); // hasil tarikan terakhir: { added, drafted, at }
  const [testi, setTesti] = useState(null);   // senarai testimoni (tab Testimoni)
  const [tStatus, setTStatus] = useState('pending');
  const [know, setKnow] = useState({});       // produk → { knowledge, link } yang sedang diedit
  const [showOther, setShowOther] = useState(false);   // papar page yang belum ditetapkan akaun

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
      if (which === 'testimonials') {
        const t = await (await fetch(`${API}?tab=testimonials`)).json();
        if (t.success) setTesti(t.testimonials); else showToast(t.error || 'Gagal muat testimoni', 'error');
      }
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

  // Jana draf berkelompok (8 komen setiap panggilan) sehingga habis; resetFirst = buang semua draf sedia ada dulu.
  const draftAll = async resetFirst => {
    if (resetFirst && !window.confirm('Jana semula SEMUA draf yang sedang menunggu? Draf sedia ada (termasuk yang anda edit tapi belum hantar) akan diganti.')) return;
    setBusy(resetFirst ? 'redraftall' : 'draft');
    try {
      const call = async body => {
        const j = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json().catch(() => ({}));
        if (!j.success) throw new Error(j.error || 'Gagal');
        return j;
      };
      if (resetFirst) { await call({ action: 'redraft_all' }); setEdits({}); setSel({}); }
      let total = 0, testi = 0;
      for (let i = 0; i < 25; i++) {
        const j = await call({ action: 'draft_now' });
        if (!j.drafted) break;
        total += j.drafted; testi += j.testimonials || 0;
        showToast(`${total} draf dijana…`, 'success');
        await load();
      }
      showToast(total ? `${total} draf dijana${testi ? ` · ${testi} calon testimoni` : ''}` : 'Tiada komen baru untuk didraf', 'success');
    } catch (e) { showToast(e.message, 'error'); }
    finally { setBusy(''); await load(); }
  };

  // Tarik komen terus dari Facebook (semua page yang hidup) tanpa tunggu webhook, kemudian jana draf untuk yang baru.
  const pullNew = async () => {
    const on = (data?.pages || []).filter(p => p.enabled);
    if (!on.length) { showToast('Tiada page yang hidup — hidupkan di Tetapan page.', 'error'); return; }
    setBusy('pull');
    try {
      const call = async body => {
        const j = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json().catch(() => ({}));
        if (!j.success) throw new Error(j.error || 'Gagal');
        return j;
      };
      let added = 0;
      const errs = [];
      for (const p of on) {
        try {
          const j = await call({ action: 'backfill', page_id: p.page_id });
          added += j.added || 0;
          if (j.errors?.length) errs.push(`${p.name || p.page_id}: ${j.errors.join(' · ')}`);
        } catch (e) { errs.push(`${p.name || p.page_id}: ${e.message}`); }
      }
      await load();
      let drafted = 0;
      if (added) {
        showToast(`${added} komen baru ditarik — menjana draf…`, 'success');
        for (let i = 0; i < 25; i++) {
          const j = await call({ action: 'draft_now' });
          if (!j.drafted) break;
          drafted += j.drafted;
          await load();
        }
      }
      const msg = added ? `${added} komen baru ditarik · ${drafted} draf dijana` : 'Tiada komen baru di Facebook';
      setPulled({ added, drafted, at: new Date().toLocaleTimeString('ms-MY', { hour: '2-digit', minute: '2-digit' }) });
      showToast(errs.length ? `${msg} · ⚠️ ${errs.join(' · ')}` : msg, errs.length ? 'error' : 'success');
    } catch (e) { showToast(e.message, 'error'); }
    finally { setBusy(''); await load(); }
  };

  // Lulus pukal: hantar jawapan (termasuk yang diedit) bagi semua komen yang ditanda, satu demi satu.
  const textOf = c => edits[c.comment_id] ?? c.draft_reply ?? '';
  const sendable = c => tab === 'pending' && c.status !== 'new' && !!textOf(c).trim();
  const bulkList = (data?.comments || []).filter(c => sel[c.comment_id] && sendable(c));
  const bulkSend = async () => {
    const list = bulkList;
    if (!list.length) return;
    if (!window.confirm(`Hantar ${list.length} jawapan yang ditanda ke Facebook sekarang? Jawapan yang dah dihantar tak boleh ditarik balik dari sini.`)) return;
    setBusy('bulk'); setBulk({ done: 0, total: list.length });
    let ok = 0; const failed = [];
    for (const c of list) {
      try {
        const j = await (await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reply', comment_id: c.comment_id, text: textOf(c) }) })).json().catch(() => ({}));
        if (!j.success) throw new Error(j.error || 'Gagal');
        ok++;
        setSel(x => { const n = { ...x }; delete n[c.comment_id]; return n; });
        setEdits(x => { const n = { ...x }; delete n[c.comment_id]; return n; });
      } catch (e) { failed.push(`${c.from_name || 'Pengguna'}: ${e.message}`); }
      setBulk({ done: ok + failed.length, total: list.length });
    }
    setBusy(''); setBulk(null);
    await load();
    if (failed.length) showToast(`${ok} dihantar · ${failed.length} gagal (masih dalam senarai) — ${failed[0]}`, 'error');
    else showToast(`${ok} jawapan dihantar ke Facebook`, 'success');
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
  const groups = accounts.map(a => ({ key: a.id, label: accLabel(a), pages: pages.filter(p => p.marketer_id === a.id) })).filter(g => g.pages.length);
  const mine = pages.filter(p => p.marketer_id);      // page HQ & ejen AI
  const others = pages.filter(p => !p.marketer_id);   // page lain yang token nampak (cth page marketer)
  const filterPages = fAccount ? mine.filter(p => p.marketer_id === fAccount) : mine;
  const products = data?.knowledge || [];
  const productLabel = key => products.find(k => k.key === key)?.label;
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
            {pageName(c.page_id)}{productLabel(c.product) ? ` · 🏷️ ${productLabel(c.product)}` : c.status !== 'new' ? ' · 🏷️ produk tak pasti' : ''} · {fmtDateTime(c.commented_at)}{c.parent_id ? ' · balasan kepada komen lain' : ''}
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
                onClick={() => { setEdits(s => { const n = { ...s }; delete n[k]; return n; }); setSel(s => { const n = { ...s }; delete n[k]; return n; }); post(`redraft${k}`, { action: 'redraft', comment_id: k }, j => j.drafted ? 'Draf baru dijana' : 'Draf akan dijana semula sebentar lagi'); }}>{busy === `redraft${k}` ? 'Menjana…' : 'Draf semula'}</button>
              {tab === 'pending' && (
                <label style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', fontWeight: 600, cursor: draft.trim() && !busy ? 'pointer' : 'not-allowed', opacity: draft.trim() ? 1 : 0.5 }}>
                  <input type="checkbox" checked={!!sel[k] && !!draft.trim()} disabled={!draft.trim() || !!busy}
                    onChange={e => setSel(x => { const n = { ...x }; if (e.target.checked) n[k] = true; else delete n[k]; return n; })}
                    style={{ width: 16, height: 16, accentColor: '#16A34A' }} />
                  Dah semak — tanda untuk hantar
                </label>
              )}
              <span style={{ marginLeft: tab === 'pending' ? 0 : 'auto', fontSize: '0.7rem', color: muted }}>{draft.length}/{MAX_REPLY}</span>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderKnowledge = k => {
    const e = know[k.key] || {};
    const knowledge = e.knowledge ?? k.knowledge ?? '';
    const link = e.link ?? k.link ?? '';
    const dirty = knowledge !== (k.knowledge ?? '') || link !== (k.link ?? '');
    const setK = patch => setKnow(s => ({ ...s, [k.key]: { ...s[k.key], ...patch } }));
    const clear = () => setKnow(s => { const n = { ...s }; delete n[k.key]; return n; });
    const inputStyle = { width: '100%', boxSizing: 'border-box', background: subBg, color: text, border, borderRadius: 8, padding: '0.5rem 0.7rem', fontSize: '0.82rem', fontFamily: 'inherit' };
    return (
      <div key={k.key} style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
          <div style={{ fontWeight: 700 }}>{k.label}</div>
          <div style={{ fontSize: '0.72rem', color: muted }}>{k.custom ? `Diubah ${fmtDateTime(k.updated_at)}` : 'Guna pengetahuan lalai'}{!knowledge.trim() ? ' · ⚠️ kosong — AI tak akan sebut harga produk ini' : ''}</div>
        </div>
        <label style={{ display: 'block', fontSize: '0.78rem', color: muted, margin: '0.6rem 0 0.3rem' }} htmlFor={`link-${k.key}`}>
          Link order (ditampal di bawah setiap jawapan untuk produk ini)
        </label>
        <input id={`link-${k.key}`} type="url" value={link} maxLength={300} placeholder="https://e-syifa.com/…"
          onChange={ev => setK({ link: ev.target.value })} style={inputStyle} />
        <label style={{ display: 'block', fontSize: '0.78rem', color: muted, margin: '0.6rem 0 0.3rem' }} htmlFor={`know-${k.key}`}>
          Pengetahuan produk (harga, pakej, cara guna, pos, jaminan). AI hanya guna maklumat di sini.
        </label>
        <textarea id={`know-${k.key}`} value={knowledge} rows={12} maxLength={6000}
          onChange={ev => setK({ knowledge: ev.target.value })} style={{ ...inputStyle, resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
          <button style={btn('#2563EB', !dirty || !!busy)} disabled={!dirty || !!busy}
            onClick={async () => { if (await post(`know${k.key}`, { action: 'update_knowledge', product: k.key, knowledge, link }, 'Pengetahuan produk disimpan')) clear(); }}>
            Simpan
          </button>
          {k.custom && (
            <button style={ghost(!!busy)} disabled={!!busy}
              onClick={async () => { if (window.confirm(`Buang perubahan dan guna semula pengetahuan lalai ${k.label}?`) && await post(`reset${k.key}`, { action: 'update_knowledge', product: k.key, reset: true }, 'Kembali ke pengetahuan lalai')) clear(); }}>
              Kembali ke lalai
            </button>
          )}
        </div>
      </div>
    );
  };

  const T_STATUS = [['pending', 'Menunggu'], ['approved', 'Diluluskan'], ['rejected', 'Ditolak']];
  const renderTestimonial = x => {
    const working = busy.endsWith(`t${x.id}`);
    const review = (status, msg) => post(`${status}t${x.id}`, { action: 'review_testimonial', id: x.id, status }, msg);
    return (
      <div key={x.id} style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.75rem', color: muted }}>
          <span>{pageName(x.page_id)} · {fmtDateTime(x.commented_at)}</span>
          <a href={x.permalink || `https://www.facebook.com/${x.comment_id}`} target="_blank" rel="noreferrer" style={{ color: '#3B82F6' }}>Buka di Facebook ↗</a>
        </div>
        <div style={{ background: subBg, border, borderRadius: 8, padding: '0.6rem 0.75rem', margin: '0.5rem 0', fontSize: '0.88rem', overflowWrap: 'anywhere' }}>
          <strong>{x.from_name || 'Pengguna'}</strong>: {x.message}
        </div>
        {x.summary && <div style={{ fontSize: '0.8rem', marginBottom: '0.5rem' }}><span style={{ color: muted }}>Ringkasan AI:</span> {x.summary}</div>}
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <select aria-label="Produk testimoni" value={x.product || ''} disabled={working} style={selectStyle}
            onChange={e => post(`productt${x.id}`, { action: 'review_testimonial', id: x.id, product: e.target.value }, 'Produk dikemas kini')}>
            <option value="">— produk tak pasti —</option>
            {products.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          {x.status !== 'approved' && <button style={btn('#16A34A', working)} disabled={working} onClick={() => review('approved', 'Testimoni diluluskan — ejen iklan boleh rujuk')}>Lulus</button>}
          {x.status !== 'rejected' && <button style={ghost(working)} disabled={working} onClick={() => review('rejected', x.status === 'approved' ? 'Testimoni dikeluarkan' : 'Ditolak')}>{x.status === 'approved' ? 'Keluarkan' : 'Tolak'}</button>}
        </div>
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
              <option value="">— keluarkan dari senarai —</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
            </select>
          </label>
        </div>
        <div style={{ marginTop: '0.6rem' }}>
          <div style={{ fontSize: '0.78rem', color: muted, marginBottom: '0.3rem' }}>
            Nota tambahan page ini (pilihan) — cth nada, promosi khas page. Harga, cara guna & link order datang dari tab Pengetahuan produk.
          </div>
          <textarea value={guide} rows={5} maxLength={4000}
            onChange={e => setGuides(s => ({ ...s, [p.page_id]: e.target.value }))}
            placeholder="Contoh: Page ini fokus ibu-ibu; guna panggilan 'puan'."
            style={{ width: '100%', boxSizing: 'border-box', background: subBg, color: text, border, borderRadius: 8, padding: '0.55rem 0.7rem', fontSize: '0.82rem', fontFamily: 'inherit', resize: 'vertical' }}
          />
          <button style={{ ...btn('#2563EB', !dirty || !!busy), marginTop: '0.4rem' }} disabled={!dirty || !!busy}
            onClick={() => post(`guide${p.page_id}`, { action: 'update_page', page_id: p.page_id, guide }, 'Nota disimpan')}>Simpan nota</button>
        </div>
        <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: border, display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <button style={ghost(!p.enabled || !!busy)} disabled={!p.enabled || !!busy}
            onClick={() => post(`backfill${p.page_id}`, { action: 'backfill', page_id: p.page_id }, j =>
              `${j.added} komen lama ditambah ke Menunggu · ${j.already_replied} dah berjawab${j.truncated ? ' · had 200 dicapai, tekan lagi selepas selesai' : ''}${j.errors?.length ? ` · ⚠️ ${j.errors.join(' · ')}` : ''}`)}>
            {busy === `backfill${p.page_id}` ? 'Menarik…' : '📥 Tarik komen lama (14 hari)'}
          </button>
          <span style={{ fontSize: '0.72rem', color: muted }}>
            {p.enabled ? 'Komen post & ads yang belum dibalas masuk ke tab Menunggu.' : 'Hidupkan page dulu.'}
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
          {tabBtn('pages', `Tetapan page${data ? ` (${mine.filter(p => p.enabled).length}/${mine.length})` : ''}`)}
          {tabBtn('knowledge', 'Pengetahuan produk')}
          {tabBtn('testimonials', `Testimoni${data?.testimonial_pending ? ` (${data.testimonial_pending})` : ''}`)}
        </div>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          {tab === 'pending' && (
            <button style={ghost(!!busy)} disabled={!!busy} title="Tarik komen 14 hari terakhir terus dari Facebook, tanpa tunggu webhook" onClick={pullNew}>
              {busy === 'pull' ? 'Menarik…' : '📥 Tarik komen baru'}
            </button>
          )}
          {tab === 'pending' && (
            <button style={ghost(!!busy)} disabled={!!busy} onClick={() => draftAll(false)}>
              {busy === 'draft' ? 'Menjana…' : '✨ Jana draf sekarang'}
            </button>
          )}
          {tab === 'pending' && (
            <button style={ghost(!!busy)} disabled={!!busy} title="Buang semua draf yang menunggu dan jana semula ikut arahan, pengetahuan & penutup terkini"
              onClick={() => draftAll(true)}>
              {busy === 'redraftall' ? 'Menjana semula…' : '♻️ Jana semula semua draf'}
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

      {data && (tab === 'pending' || tab === 'done') && mine.length > 0 && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.9rem', fontSize: '0.78rem', color: muted }}>
          Papar:
          <select aria-label="Tapis ikut akaun" value={fAccount} onChange={e => { setFAccount(e.target.value); setFPage(''); }} style={selectStyle}>
            <option value="">Semua akaun</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
          </select>
          <select aria-label="Tapis ikut page" value={fPage} onChange={e => setFPage(e.target.value)} style={selectStyle}>
            <option value="">Semua page</option>
            {filterPages.map(p => <option key={p.page_id} value={p.page_id}>{p.name || p.page_id}</option>)}
          </select>
        </div>
      )}

      {tab === 'pending' && pulled && (
        <div role="status" style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', justifyContent: 'space-between', background: cardBg, border, borderLeft: `4px solid ${pulled.added ? '#16A34A' : '#94A3B8'}`, borderRadius: 10, padding: '0.55rem 0.9rem', marginBottom: '0.75rem', color: text, fontSize: '0.82rem' }}>
          <span>
            {pulled.added
              ? <><strong>🔔 {pulled.added} komen baru</strong> masuk dari Facebook · {pulled.drafted} draf dijana</>
              : <>Tiada komen baru di Facebook</>}
            <span style={{ color: muted }}> · tarikan {pulled.at}</span>
          </span>
          <button onClick={() => setPulled(null)} aria-label="Tutup notis" style={{ background: 'none', border: 'none', color: muted, cursor: 'pointer', fontSize: '1rem', lineHeight: 1 }}>×</button>
        </div>
      )}

      {data && tab === 'pending' && data.comments.some(sendable) && (() => {
        const can = data.comments.filter(sendable);
        const all = can.length > 0 && can.every(c => sel[c.comment_id]);
        return (
          <div style={{ position: 'sticky', top: 8, zIndex: 5, display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', background: cardBg, border, borderRadius: 10, padding: '0.6rem 0.9rem', marginBottom: '0.75rem', color: text, fontSize: '0.8rem', boxShadow: '0 2px 10px rgba(0,0,0,0.18)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: busy ? 'not-allowed' : 'pointer', fontWeight: 600 }}>
              <input type="checkbox" checked={all} disabled={!!busy}
                onChange={e => setSel(e.target.checked ? Object.fromEntries(can.map(c => [c.comment_id, true])) : {})}
                style={{ width: 16, height: 16, accentColor: '#16A34A' }} />
              Tanda semua ({can.length})
            </label>
            <span style={{ color: muted }}>{bulkList.length} ditanda</span>
            <button style={{ ...btn('#16A34A', !!busy || !bulkList.length), marginLeft: 'auto' }} disabled={!!busy || !bulkList.length} onClick={bulkSend}>
              {bulk ? `Menghantar ${bulk.done}/${bulk.total}…` : `Lulus & hantar yang ditanda (${bulkList.length})`}
            </button>
          </div>
        );
      })()}

      {!data ? <div style={{ color: muted, fontSize: '0.85rem' }}>Memuatkan…</div>
        : tab === 'pages' ? (
          !pages.length ? <div style={card}>Belum ada page. Tekan <strong>Sync page</strong> untuk tarik semua page yang token HQ dan ejen AI boleh akses.</div>
            : (
              <>
                {!mine.length && <div style={card}>Belum ada page ditetapkan kepada HQ atau ejen AI. Tekan <strong>＋ Tambah page</strong> di bawah dan pilih akaun untuk page yang anda guna.</div>}
                {groups.map(g => (
                  <div key={g.key}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 700, margin: '1rem 0 0.5rem' }}>{g.label} <span style={{ color: muted, fontWeight: 500 }}>· {g.pages.length} page</span></div>
                    {g.pages.map(renderPage)}
                  </div>
                ))}
                {others.length > 0 && (
                  <div style={{ marginTop: '1rem' }}>
                    <button style={ghost(false)} aria-expanded={showOther} onClick={() => setShowOther(v => !v)}>
                      {showOther ? '− Sorok page lain' : `＋ Tambah page (${others.length} page lain)`}
                    </button>
                    {showOther && (
                      <div style={{ ...card, marginTop: '0.6rem' }}>
                        <div style={{ fontSize: '0.78rem', color: muted, marginBottom: '0.5rem' }}>
                          Page lain yang token boleh akses (cth page marketer). Pilih akaun untuk masukkan page ke senarai di atas.
                        </div>
                        {others.map(p => (
                          <div key={p.page_id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', padding: '0.4rem 0', borderTop: border, fontSize: '0.82rem' }}>
                            <span style={{ overflowWrap: 'anywhere' }}>{p.name || p.page_id}</span>
                            <select aria-label={`Akaun untuk ${p.name || p.page_id}`} value="" disabled={!!busy} style={selectStyle}
                              onChange={e => e.target.value && post(`account${p.page_id}`, { action: 'update_page', page_id: p.page_id, marketer_id: e.target.value }, 'Page ditambah')}>
                              <option value="">— pilih akaun —</option>
                              {accounts.map(a => <option key={a.id} value={a.id}>{accLabel(a)}</option>)}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )
        ) : tab === 'knowledge' ? (
          <>
            <div style={{ ...card, fontSize: '0.8rem' }}>
              AI kenal produk setiap komen daripada link iklan post itu, dan jawab guna pengetahuan produk tersebut sahaja.
              Di bawah setiap jawapan (kecuali jawapan aduan parcel / scam), sistem tampal penutup ini bersama link order produk:
              <div style={{ background: subBg, border, borderRadius: 8, padding: '0.5rem 0.7rem', marginTop: '0.5rem', whiteSpace: 'pre-wrap', color: muted }}>
                {`[jawapan AI]\n\n${data.footer || ''}\n[link order produk]`}
              </div>
            </div>
            {products.map(renderKnowledge)}
          </>
        ) : tab === 'testimonials' ? (
          <>
            <div style={{ ...card, fontSize: '0.8rem' }}>
              AI tanda komen yang berbentuk testimoni semasa menjana draf. Testimoni yang anda <strong>luluskan</strong> jadi rujukan angle untuk ejen iklan (Miya, Phoenix) — diolah semula, tanpa nama. Yang belum diluluskan tidak dihantar ke mana-mana.
            </div>
            <div style={{ marginBottom: '0.9rem' }}>
              {T_STATUS.map(([v, label]) => (
                <button key={v} onClick={() => setTStatus(v)} aria-pressed={tStatus === v} style={{ ...ghost(false), marginRight: '0.35rem', fontWeight: tStatus === v ? 700 : 500, background: tStatus === v ? 'rgba(148,163,184,0.22)' : 'transparent' }}>
                  {label}{testi ? ` (${testi.filter(x => x.status === v).length})` : ''}
                </button>
              ))}
            </div>
            {!testi ? <div style={{ color: muted, fontSize: '0.85rem' }}>Memuatkan…</div>
              : testi.filter(x => x.status === tStatus).length ? testi.filter(x => x.status === tStatus).map(renderTestimonial)
                : <div style={card}>{tStatus === 'pending' ? 'Tiada calon testimoni menunggu. Calon baru muncul bila AI jumpa komen testimoni semasa draf.' : 'Tiada testimoni dalam senarai ini.'}</div>}
          </>
        ) : data.comments.length ? data.comments.map(renderComment)
          : (
            <div style={card}>
              {tab === 'done' ? 'Belum ada komen yang diselesaikan.'
                : (fAccount || fPage) ? 'Tiada komen menunggu untuk tapisan ini.'
                : mine.some(p => p.enabled) ? 'Tiada komen menunggu. 🎉'
                  : 'Tiada page dihidupkan lagi — buka tab Tetapan page, Sync page, kemudian hidupkan page yang anda mahu.'}
            </div>
          )}
    </div>
  );
}
