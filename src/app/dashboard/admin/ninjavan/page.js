'use client';

import { useState, useCallback } from 'react';
import PosCodDashboard from '@/components/ninjavan/PosCodDashboard';
import RemittancePanel from '@/components/ninjavan/RemittancePanel';
import ReconcilePanel from '@/components/ninjavan/ReconcilePanel';

// Dashboard Pos & COD HQ (super_admin). Tab HQ = parcel order HQ · tab Fighter = parcel fighter yang guna akaun NinjaVan HQ
// (tanda COD diterima → kredit COD ke bil fighter).
export default function NinjaVanDashboardPage() {
  const [view, setView] = useState('dashboard');   // dashboard | reconcile
  const [scope, setScope] = useState('hq');
  const [reloadKey, setReloadKey] = useState(0);   // panel remittance ubah status COD → muat semula dashboard
  const urlFor = useCallback((period, product = 'all') => `/api/admin/ninjavan/summary?period=${period}&scope=${scope}&product=${product}`, [scope]);
  const tab = (value, text) => (
    <button key={value} onClick={() => setScope(value)} style={{
      padding: '0.35rem 0.85rem', borderRadius: 6, fontSize: '0.78rem', cursor: 'pointer', border: 'none', marginRight: '0.35rem',
      fontWeight: scope === value ? 700 : 500, background: scope === value ? '#DC2626' : 'rgba(148,163,184,0.15)', color: scope === value ? '#fff' : 'inherit',
    }}>{text}</button>
  );
  const viewTab = (value, text) => (
    <button key={value} onClick={() => setView(value)} style={{
      padding: '0.5rem 1rem', borderRadius: 8, fontSize: '0.85rem', cursor: 'pointer', marginRight: '0.4rem',
      fontWeight: view === value ? 800 : 500, border: view === value ? '1px solid #DC2626' : '1px solid rgba(148,163,184,0.25)',
      background: view === value ? 'rgba(220,38,38,0.12)' : 'transparent', color: 'inherit',
    }}>{text}</button>
  );
  return (
    <>
    <div style={{ marginBottom: '0.9rem' }}>{viewTab('dashboard', '🚚 Dashboard')}{viewTab('reconcile', '🧾 Rekonsiliasi')}</div>
    {view === 'reconcile' ? <ReconcilePanel /> : <>
    <RemittancePanel onChanged={() => setReloadKey(k => k + 1)} />
    <PosCodDashboard
      key={`${scope}-${reloadKey}`}
      urlFor={urlFor}
      canRemit
      showFighter={scope === 'fighter'}
      headerExtra={<>{tab('hq', '🏢 HQ')}{tab('fighter', '🥊 Fighter')}</>}
      subtitle={scope === 'fighter'
        ? 'Parcel fighter dalam akaun NinjaVan HQ · COD yang ditanda diterima dikreditkan ke bil fighter'
        : undefined}
      remitNote={scope === 'fighter' ? 'COD ini akan dikreditkan ke bil fighter.' : undefined}
    />
    </>}
    </>
  );
}
