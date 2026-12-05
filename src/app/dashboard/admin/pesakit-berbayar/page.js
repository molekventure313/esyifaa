'use client';

import { useState, useEffect, useCallback } from 'react';
import { useToast } from '@/components/ui/Toast';
import { isPhysicalOrder, SP_FILTER_GROUPS, spFilterLabel } from '@/lib/products';
import EditShippingModal, { ShippingIssues } from '@/components/orders/EditShippingModal';
import { openMergedWaybills, WAYBILL_CHUNK, WAYBILL_FILE_MAX } from '@/lib/ninjavan/waybill-client';

// Tarikh + masa ringkas (MYT ikut browser), cth: "27 Sep, 3:45 PTG"
const fmtDateTime = (d) => d
  ? new Date(d).toLocaleString('ms-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  : '—';

const PAYMENT_STATUS_LABELS = {
  completed: { label: 'Selesai', color: '#10B981', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', icon: '✅' },
  pending:   { label: 'Pending', color: '#F59E0B', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', icon: '⏳' },
  failed:    { label: 'Gagal',   color: '#EF4444', bg: 'rgba(239,68,68,0.12)',  border: 'rgba(239,68,68,0.3)',  icon: '❌' },
  cancelled: { label: 'Dibatal', color: '#94A3B8', bg: 'rgba(148,163,184,0.12)', border: 'rgba(148,163,184,0.3)', icon: '🚫' },
};

// Status parcel NinjaVan (API + webhook) — kumpulan dari statusGroupOf (lib/ninjavan/shipments)
const NV_GROUPS = {
  pending_pickup: { label: 'Menunggu Pickup',  color: '#F59E0B', icon: '⏳' },
  in_transit:     { label: 'Dalam Perjalanan', color: '#3B82F6', icon: '🚚' },
  exception:      { label: 'Gagal Hantar',     color: '#EF4444', icon: '⚠️' },
  delivered:      { label: 'Delivered',        color: '#10B981', icon: '✅' },
  returned:       { label: 'Return',           color: '#8B5CF6', icon: '↩️' },
  cancelled:      { label: 'Dibatal',          color: '#94A3B8', icon: '🚫' },
  failed:         { label: 'Gagal Dihantar',   color: '#EF4444', icon: '❌' },
};
const NV_BATCH = 10;   // had /api/admin/ninjavan/push setiap panggilan
const nvActive = o => o.nv && !['cancelled', 'failed'].includes(o.nv.group);

const PAYMENT_TYPE_LABELS = {
  cod:         { label: 'COD', color: '#F97316', bg: 'rgba(249,115,22,0.12)', border: 'rgba(249,115,22,0.3)', icon: '📦' },
  fpx_payment: { label: 'FPX', color: '#60A5FA', bg: 'rgba(96,165,250,0.12)', border: 'rgba(96,165,250,0.3)', icon: '💳' },
};

export default function PengurusanOrderPage() {
  const [orders,              setOrders]              = useState([]);
  const [loading,             setLoading]             = useState(true);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [paymentTypeFilter,   setPaymentTypeFilter]   = useState('all');
  const [searchTerm,          setSearchTerm]          = useState('');
  const [period,              setPeriod]              = useState('today'); // today | yesterday | month | year | all
  const [productFilter,       setProductFilter]       = useState('all');   // all | sabun-garam | garam-pengasihan | kasturi-kijang | digital
  const [spFilter,            setSpFilter]            = useState('all');   // all | <source SP HQ> | s:<slug> (SP Generator)
  const [spPages,             setSpPages]             = useState([]);      // SP Generator yang dipublish
  const [ownerFilter,         setOwnerFilter]         = useState('all');   // all | hq | <marketer id> (ketua termasuk teamsale)
  const [lastUpdated,         setLastUpdated]         = useState('');
  const [stats, setStats] = useState({
    total_completed: 0, total_pending: 0, total_failed: 0,
    total_cod: 0, total_fpx: 0, total_revenue_rm: 0,
  });

  const [marketers, setMarketers] = useState([]);
  useEffect(() => {
    fetch('/api/admin/marketers')
      .then(res => res.json())
      .then(data => {
        if (data.success) setMarketers(data.data || []);
      })
      .catch(console.error);
  }, []);

  // Multi-select delete
  const [selectedIds,   setSelectedIds]   = useState(new Set());
  const [deleting,      setDeleting]      = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Export
  const [exporting,       setExporting]       = useState(false);
  const [notExportedOnly, setNotExportedOnly] = useState(false);
  const [channel,         setChannel]         = useState('all');   // all | web | whatsapp
  const [lastExport,      setLastExport]      = useState(null);  // { at, count, latest_order_at }
  const [notExportedCount, setNotExportedCount] = useState(0);   // order fizikal selesai yang belum export

  // Return COD
  const [returningId, setReturningId] = useState(null);

  // NinjaVan API (hantar terus, waybill, batal)
  const [nvPushing, setNvPushing] = useState(false);
  const [nvBusyId,  setNvBusyId]  = useState(null);
  const [printFilter, setPrintFilter] = useState('all');   // all | unprinted | printed (waybill NinjaVan)
  const [problemOnly, setProblemOnly] = useState(false);   // ❌ Perlu dibetulkan (gagal push / alamat bermasalah)
  const [problemCount, setProblemCount] = useState(0);
  const [dupOnly, setDupOnly] = useState(false);            // 🔁 Order duplikat (telefon + produk sama dalam 7 hari)
  const [dupCount, setDupCount] = useState(0);
  const [editing, setEditing] = useState(null);             // order yang sedang dibetulkan
  const [nvEnv,     setNvEnv]     = useState('sandbox');
  // Dari kad "Belum Push NinjaVan" (Pos & COD): ?belum_push=1 → terus tapis order selesai belum dihantar
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('belum_push')) { setNotExportedOnly(true); setPaymentStatusFilter('all'); }
  }, []);
  // ⚠️ Amaran: order selesai belum push > 3 hari, parcel menunggu pickup > 7 hari
  const [nvAlerts,  setNvAlerts]  = useState(null);
  const [alertOpen, setAlertOpen] = useState(false);

  const { showToast } = useToast();

  const [isLightMode, setIsLightMode] = useState(false);
  useEffect(() => {
    const checkTheme = () => {
      const isLight = document.body.classList.contains('light-mode') ||
        document.documentElement.getAttribute('data-theme') === 'light';
      setIsLightMode(isLight);
    };
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const cardBg        = isLightMode ? '#FFFFFF' : '#10131A';
  const subCardBg     = isLightMode ? '#F8FAFC' : '#090A0F';
  const cardBorder    = isLightMode ? '1px solid #E2E8F0' : '1px solid rgba(255,255,255,0.08)';
  const textPrimary   = isLightMode ? '#0F172A' : '#F9FAFB';
  const textSecondary = isLightMode ? '#475569' : '#9CA3AF';
  const textMuted     = isLightMode ? '#64748B' : '#6B7280';

  const fetchOrders = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (paymentStatusFilter !== 'all') params.set('payment_status', paymentStatusFilter);

      if (paymentTypeFilter === 'physical') {
        params.set('physical', 'true');
      } else if (paymentTypeFilter !== 'all') {
        params.set('payment_type', paymentTypeFilter);
      }

      if (searchTerm.trim()) params.set('search', searchTerm.trim());
      // Tapis di server — kalau tak, hanya 100 order terbaru disemak & order lama yang belum export tercicir
      if (notExportedOnly) params.set('not_exported', 'true');
      // Belum/Dah print juga di server — parcel boleh jadi untuk order lama di luar 100 terbaru
      if (printFilter !== 'all') params.set('print', printFilter);
      if (problemOnly) params.set('problem', 'true');
      if (dupOnly) params.set('duplicate', 'true');
      if (productFilter !== 'all') params.set('product', productFilter);
      if (ownerFilter !== 'all') params.set('owner', ownerFilter);
      if (spFilter !== 'all') params.set('sp', spFilter);
      if (channel !== 'all') params.set('channel', channel);   // statistik ikut penapis
      params.set('period', period);

      const res  = await fetch(`/api/payments/list?${params.toString()}`);
      const json = await res.json();
      if (res.ok && json.success) {
        setOrders(json.data || []);
        setStats(json.stats || { total_completed: 0, total_pending: 0, total_failed: 0, total_cod: 0, total_fpx: 0, total_revenue_rm: 0 });
        setLastUpdated(new Date().toLocaleTimeString('ms-MY'));
        setLastExport(json.last_export || null);
        setNvEnv(json.nv_env || 'sandbox');
        setSpPages(json.sp_pages || []);
        setNotExportedCount(json.stats?.not_exported_physical ?? 0);
        setDupCount(json.stats?.duplicate_30d ?? 0);
        setSelectedIds(prev => {
          const newIds = new Set((json.data || []).map(o => o.id));
          return new Set([...prev].filter(id => newIds.has(id)));
        });
      }
    } catch {
      showToast('Ralat memuatkan senarai order', 'error');
    } finally {
      setLoading(false);
    }
  }, [paymentStatusFilter, paymentTypeFilter, searchTerm, notExportedOnly, printFilter, problemOnly, dupOnly, productFilter, ownerFilter, spFilter, channel, period]);

  // Bilangan order "Perlu dibetulkan" — setiap 60s (berat; bukan setiap refresh 15s)
  const fetchProblemCount = useCallback(async () => {
    try {
      const j = await (await fetch('/api/payments/list?problem=true&count_only=true')).json();
      if (j.success) setProblemCount(j.count || 0);
    } catch { /* abaikan */ }
  }, []);
  useEffect(() => { fetchProblemCount(); const h = setInterval(fetchProblemCount, 60000); return () => clearInterval(h); }, [fetchProblemCount]);

  // Amaran NinjaVan — setiap 5 minit. Pop-up keluar sekali setiap sesi, atau bila bilangan bertambah.
  const fetchNvAlerts = useCallback(async () => {
    try {
      const j = await (await fetch('/api/admin/ninjavan/alerts')).json();
      if (!j.success) return;
      setNvAlerts(j);
      const uc = j.unpaid_cod?.length || 0;
      const sig = `${j.unpushed.length}:${j.stale_pickup.length}:${uc}`;
      let seen = null;
      try { seen = sessionStorage.getItem('nvAlertSeen'); } catch { /* abaikan */ }
      const [su, sp, sc] = (seen || '0:0:0').split(':').map(n => Number(n) || 0);
      if ((j.unpushed.length || j.stale_pickup.length || uc) && (!seen || j.unpushed.length > su || j.stale_pickup.length > sp || uc > sc)) {
        setAlertOpen(true);
        try { sessionStorage.setItem('nvAlertSeen', sig); } catch { /* abaikan */ }
      }
    } catch { /* abaikan */ }
  }, []);
  useEffect(() => { fetchNvAlerts(); const h = setInterval(fetchNvAlerts, 300000); return () => clearInterval(h); }, [fetchNvAlerts]);

  // Klik order dalam amaran → cari order itu dalam jadual
  const focusOrder = (a) => {
    setAlertOpen(false);
    setNotExportedOnly(false); setProblemOnly(false); setDupOnly(false); setPrintFilter('all');
    setPaymentStatusFilter('all'); setPaymentTypeFilter('all');
    setSearchTerm((a.phone || a.name || '').replace(/^\+?6?0?/, '') || a.name);
  };

  useEffect(() => {
    fetchOrders();
    const interval = setInterval(fetchOrders, 15000);
    return () => clearInterval(interval);
  }, [fetchOrders]);

  // ─── Display filter (client-side) ─────────────────────────────────────────
  // notExportedOnly toggle menapis display table, bukan sekadar export action
  const displayOrders = orders.filter(o =>
    (!notExportedOnly || (!o.ninjavan_exported_at && o.payment_status === 'completed' && !o.returned_at && isPhysicalOrder(o))) &&
    (channel === 'all' || (o.order_channel || 'web') === channel) &&
    (printFilter === 'all' || (nvActive(o) && (printFilter === 'unprinted' ? !o.nv.printed_at : !!o.nv.printed_at)))
  );

  // ─── Selection ─────────────────────────────────────────────────────────────
  const toggleSelect    = (id) => setSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleSelectAll = () => setSelectedIds(prev => prev.size === displayOrders.length ? new Set() : new Set(displayOrders.map(o => o.id)));
  const allSelected     = displayOrders.length > 0 && selectedIds.size === displayOrders.length;
  const someSelected    = selectedIds.size > 0;

  // ─── Delete ────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (selectedIds.size === 0) return;
    setDeleting(true);
    setConfirmDelete(false);
    try {
      const res  = await fetch('/api/orders/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        showToast(json.message || `${json.deleted} order dipadam.`, 'success');
        setSelectedIds(new Set());
        await fetchOrders();
      } else {
        showToast(json.error || 'Ralat semasa memadam order.', 'error');
      }
    } catch {
      showToast('Ralat rangkaian. Sila cuba lagi.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  // ─── Export NinjaVan ───────────────────────────────────────────────────────
  const handleExport = async (specificIds) => {
    setExporting(true);
    try {
      const params = new URLSearchParams();

      // Export only selected IDs if provided
      const idsToExport = specificIds ?? [...selectedIds];
      if (idsToExport.length > 0) {
        params.set('ids', idsToExport.join(','));
      } else {
        // Export all visible orders (based on current filters)
        if (paymentTypeFilter === 'physical') params.set('physical', 'true');
        else if (paymentTypeFilter !== 'all') params.set('payment_type', paymentTypeFilter);
        if (paymentStatusFilter !== 'all') params.set('status', paymentStatusFilter);
        if (notExportedOnly) params.set('not_exported', 'true'); // ← filter belum diexport
        if (productFilter !== 'all') params.set('product', productFilter);
        if (ownerFilter !== 'all') params.set('owner', ownerFilter);
        if (spFilter !== 'all') params.set('sp', spFilter);
        if (channel !== 'all') params.set('channel', channel);
        params.set('period', period);
      }

      const res = await fetch(`/api/orders/export-ninjavan?${params.toString()}`);

      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Export gagal (${res.status})`);
      }

      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      const today = new Date().toISOString().slice(0, 10);
      a.href     = url;
      a.download = `ninjavan_orders_${today}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showToast(`CSV berjaya diexport! (${idsToExport.length || 'semua'} order)`, 'success');
      setSelectedIds(new Set());
      await fetchOrders(); // refresh — badge "Dah Export" akan muncul
    } catch (err) {
      showToast(err.message || 'Export gagal', 'error');
    } finally {
      setExporting(false);
    }
  };

  // ─── NinjaVan API ──────────────────────────────────────────────────────────
  const canPushNv = o => o.payment_status === 'completed' && isPhysicalOrder(o) && !o.returned_at && !nvActive(o);
  // Boleh dibetulkan: fizikal, belum di-return, belum dihantar (atau parcel masih menunggu pickup)
  const nvPending = o => o.nv && (o.nv.group === 'pending_pickup' || o.nv.status === 'Pickup Exception');
  const canEditShipping = o => isPhysicalOrder(o) && !o.returned_at && (o.nv ? (!nvActive(o) || nvPending(o)) : !o.ninjavan_exported_at);
  const saveShipping = async body => {
    const res = await fetch(`/api/orders/${editing.id}/shipping`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return res.json().catch(() => ({ success: false, error: `Ralat (${res.status})` }));
  };

  const handlePushNv = async (ids) => {
    const list = ids.filter(id => { const o = orders.find(x => x.id === id); return o && canPushNv(o); });
    if (!list.length) { showToast('Tiada order yang boleh dihantar (mesti fizikal, selesai & belum ada parcel aktif).', 'error'); return; }
    if (!confirm(`Hantar ${list.length} order ke NinjaVan${nvEnv === 'sandbox' ? ' (SANDBOX — ujian)' : ''}?`)) return;
    setNvPushing(true);
    let sent = 0;
    const errors = [];
    try {
      for (let i = 0; i < list.length; i += NV_BATCH) {
        const res  = await fetch('/api/admin/ninjavan/push', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: list.slice(i, i + NV_BATCH) }),
        });
        const json = await res.json().catch(() => ({}));
        if (!json.results) { errors.push(json.error || `Ralat (${res.status})`); break; }
        for (const r of json.results) {
          if (r.ok) sent++;
          else errors.push(`${orders.find(o => o.id === r.id)?.full_name || r.id}: ${r.error}`);
        }
      }
      if (sent) showToast(`${sent} order dihantar ke NinjaVan.`, 'success');
      if (errors.length) showToast(`${errors.length} gagal — ${errors.slice(0, 2).join(' | ')}. Semua ralat disimpan: buka penapis ❌ Perlu dibetulkan.`, 'error');
      fetchProblemCount();
      setSelectedIds(new Set());
      await fetchOrders();
    } catch {
      showToast('Ralat rangkaian. Sila cuba lagi.', 'error');
    } finally {
      setNvPushing(false);
    }
  };

  const handleRestoreDuplicate = async (order) => {
    const msg = order.payment_status === 'cancelled'
      ? `Pulihkan order ${order.full_name}? Order akan jadi Selesai semula & stok ditolak.\n\n${order.duplicate_note}`
      : `Buang tanda duplikat order ${order.full_name}?\n\n${order.duplicate_note}`;
    if (!confirm(msg)) return;
    const j = await (await fetch(`/api/orders/${order.id}/duplicate`, { method: 'PATCH' })).json().catch(() => ({}));
    showToast(j.success ? j.message : (j.error || 'Gagal'), j.success ? 'success' : 'error');
    fetchOrders();
  };

  const handlePrintWaybill = async (ids) => {
    const list = ids.filter(id => { const o = orders.find(x => x.id === id); return o && nvActive(o); });
    if (!list.length) { showToast('Tiada parcel NinjaVan untuk order dipilih.', 'error'); return; }
    if (list.length > WAYBILL_FILE_MAX) showToast(`Menyediakan ${list.length} waybill — akan dimuat turun sebagai beberapa fail PDF (${WAYBILL_FILE_MAX} setiap fail). Jangan tutup halaman.`, 'info');
    else if (list.length > WAYBILL_CHUNK) showToast(`Menyediakan ${list.length} waybill — sila tunggu, PDF akan dibuka bila siap.`, 'info');
    try {
      const { pages, errors, files } = await openMergedWaybills(part => `/api/admin/ninjavan/waybill?ids=${part.join(',')}`, list);
      const done = files ? `${pages} waybill dimuat turun dalam ${files} fail PDF (folder Downloads)` : `${pages} waybill dibuka`;
      if (errors.length) showToast(`${done} · ${errors.length} ralat — ${errors.slice(0, 2).join(' | ')}`, 'error');
      else if (files) showToast(`${done}.`, 'success');
      else if (list.length > WAYBILL_CHUNK) showToast(`${pages} waybill sedia untuk dicetak.`, 'success');
    } catch (e) {
      showToast(`Gagal sediakan waybill: ${e.message}`, 'error');
    }
    fetchOrders();   // segarkan tanda "Dah print"
  };

  const handleCancelNv = async (order) => {
    if (!confirm(`Batal parcel NinjaVan ${order.nv?.tracking_number} (${order.full_name})?\n\nHanya parcel yang belum di-pickup boleh dibatalkan.`)) return;
    setNvBusyId(order.id);
    try {
      const res  = await fetch('/api/admin/ninjavan/cancel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ submission_id: order.id }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Gagal membatalkan parcel');
      showToast(`Parcel ${json.tracking_number} dibatalkan.`, 'success');
      await fetchOrders();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setNvBusyId(null);
    }
  };

  // ─── Return COD ────────────────────────────────────────────────────────────
  // ─── Mark as Paid (FPX pending/gagal — pelanggan bayar melalui WhatsApp/transfer) ───
  const [payingId, setPayingId] = useState(null);
  const handleMarkPaid = async (order) => {
    const reference = window.prompt(
      `Tanda PAID: ${order.full_name} (${order.phone}) — RM ${parseFloat(order.amount_paid || 0).toFixed(2)}

` +
      `Stok akan ditolak & sales dikira. No. rujukan / nota bayaran (pilihan):`, ''
    );
    if (reference === null) return; // batal
    setPayingId(order.id);
    try {
      const res  = await fetch(`/api/orders/${order.id}/mark-paid`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Gagal menanda paid');
      showToast(json.message || 'Order ditanda PAID', 'success');
      await fetchOrders();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setPayingId(null);
    }
  };

  const handleReturn = async (orderId, orderName) => {
    if (!confirm(`Return order COD dari ${orderName}?\n\nStok akan ditambah semula ke dalam sistem.`)) return;
    setReturningId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}/return`, { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        showToast(json.message || 'Return berjaya. Stok dikembalikan.', 'success');
        await fetchOrders();
      } else {
        showToast(json.error || 'Return gagal', 'error');
      }
    } catch {
      showToast('Ralat rangkaian. Sila cuba lagi.', 'error');
    } finally {
      setReturningId(null);
    }
  };

  const formatDate = (d) => d
    ? new Date(d).toLocaleDateString('ms-MY', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';
  const formatTime = (d) => d
    ? new Date(d).toLocaleTimeString('ms-MY', { hour: '2-digit', minute: '2-digit', hour12: false })
    : '';

  const StatusBadge = ({ status }) => {
    const s = PAYMENT_STATUS_LABELS[status] || PAYMENT_STATUS_LABELS.pending;
    return (
      <span style={{ fontSize: '0.7rem', padding: '0.2rem 0.55rem', borderRadius: '10px', background: s.bg, border: `1px solid ${s.border}`, color: s.color, fontWeight: 700, whiteSpace: 'nowrap' }}>
        {s.icon} {s.label}
      </span>
    );
  };

  const TypeBadge = ({ type }) => {
    const t = PAYMENT_TYPE_LABELS[type] || PAYMENT_TYPE_LABELS.fpx_payment;
    return (
      <span style={{ fontSize: '0.7rem', padding: '0.2rem 0.55rem', borderRadius: '10px', background: t.bg, border: `1px solid ${t.border}`, color: t.color, fontWeight: 700, whiteSpace: 'nowrap' }}>
        {t.icon} {t.label}
      </span>
    );
  };

  return (
    <div style={{ fontFamily: 'var(--font-inter), -apple-system, sans-serif', color: textPrimary, padding: '0.25rem 0' }}>

      {/* ─── Header ─── */}
      <div style={{
        padding: '1.25rem 1.5rem', borderRadius: '8px', marginBottom: '1.5rem',
        background: cardBg, border: cardBorder,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: '1rem',
        boxShadow: isLightMode ? '0 1px 3px rgba(0,0,0,0.05)' : 'none',
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.25rem' }}>
            <span style={{ fontSize: '0.725rem', fontWeight: 700, color: isLightMode ? '#1D4ED8' : '#60A5FA', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              📦 PENGURUSAN ORDER
            </span>
          </div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, color: textPrimary, letterSpacing: '-0.02em' }}>
            Pengurusan Order
          </h1>
          <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: textSecondary }}>
            Semua order FPX (Pengisian ESyifaa) &amp; COD (Sabun Garam) — dikemaskini setiap 15 saat
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          {/* Toggle: Belum Diexport Sahaja */}
          <button
            onClick={() => setNotExportedOnly(v => !v)}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem',
              padding: '0.5rem 0.9rem', borderRadius: '8px', fontSize: '0.78rem',
              fontWeight: 700, cursor: 'pointer',
              background: notExportedOnly
                ? (isLightMode ? '#FEF3C7' : 'rgba(253,224,71,0.15)')
                : subCardBg,
              color: notExportedOnly ? '#D97706' : textSecondary,
              border: notExportedOnly
                ? '1.5px solid #F59E0B'
                : cardBorder,
              transition: 'all 0.15s',
            }}
          >
            {notExportedOnly ? '✅' : '⬜'} Belum Diexport Sahaja
            <span style={{
              fontSize: '0.7rem', fontWeight: 800, padding: '0.05rem 0.45rem', borderRadius: '10px',
              background: notExportedCount > 0 ? '#F59E0B' : (isLightMode ? '#E2E8F0' : 'rgba(255,255,255,0.1)'),
              color: notExportedCount > 0 ? '#fff' : textMuted,
            }} title="Order fizikal (selesai) yang belum diexport ke NinjaVan">{notExportedCount}</span>
          </button>

          {/* Export All Physical Completed Button */}
          <button
            onClick={() => {
              // Quick export: physical + completed, honoring notExportedOnly filter
              const physicalCompleted = orders.filter(o =>
                o.payment_status === 'completed' &&
                isPhysicalOrder(o) &&                            // COD + FPX sabun / garam / kasturi
                (!notExportedOnly || !o.ninjavan_exported_at)   // ← filter belum diexport
              );
              handleExport(physicalCompleted.map(o => o.id));
            }}
            disabled={exporting}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem',
              padding: '0.5rem 1rem', borderRadius: '8px', fontSize: '0.8rem',
              fontWeight: 700, cursor: exporting ? 'not-allowed' : 'pointer',
              background: isLightMode ? '#1E40AF' : '#2563EB',
              color: '#fff', border: 'none',
              opacity: exporting ? 0.7 : 1,
            }}
          >
            {exporting ? '⏳ Exporting...' : '📦 Export NinjaVan'}
          </button>

          {/* Hantar terus ke NinjaVan (API) — order fizikal selesai yang belum ada parcel aktif */}
          <button
            onClick={() => handlePushNv(displayOrders.filter(canPushNv).map(o => o.id))}
            disabled={nvPushing}
            title="Hantar terus ke sistem NinjaVan — tak perlu upload CSV"
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem',
              padding: '0.5rem 1rem', borderRadius: '8px', fontSize: '0.8rem',
              fontWeight: 700, cursor: nvPushing ? 'not-allowed' : 'pointer',
              background: '#DC2626', color: '#fff', border: 'none',
              opacity: nvPushing ? 0.7 : 1,
            }}
          >
            {nvPushing ? '⏳ Menghantar...' : `🚀 Hantar ke NinjaVan (${displayOrders.filter(canPushNv).length})`}
            {nvEnv === 'sandbox' && <span style={{ fontSize: '0.6rem', fontWeight: 800, padding: '0.05rem 0.35rem', borderRadius: '4px', background: 'rgba(255,255,255,0.25)' }}>SANDBOX</span>}
          </button>

          {/* Export terakhir */}
          <div
            title={lastExport ? `Export terakhir: ${new Date(lastExport.at).toLocaleString('ms-MY')}` : ''}
            style={{
              fontSize: '0.74rem', color: textSecondary, background: subCardBg, border: cardBorder,
              padding: '0.4rem 0.75rem', borderRadius: '8px', lineHeight: 1.45,
            }}
          >
            {lastExport ? (
              <>
                🕒 Export terakhir: <strong style={{ color: textPrimary }}>{fmtDateTime(lastExport.at)}</strong> · {lastExport.count} order
                <br />
                <span style={{ color: textMuted }}>Order terbaru dalam export itu: <strong style={{ color: textSecondary }}>{fmtDateTime(lastExport.latest_order_at)}</strong></span>
              </>
            ) : (
              <>🕒 Belum pernah export</>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '0.75rem', color: textMuted, background: subCardBg, padding: '0.4rem 0.85rem', borderRadius: '6px', border: cardBorder }}>
            Dikemaskini: <strong style={{ color: '#60A5FA' }}>{lastUpdated || 'Baru sahaja'}</strong>
          </div>
          <div style={{ fontSize: '0.8rem', fontWeight: 700, background: subCardBg, padding: '0.4rem 0.85rem', borderRadius: '6px', border: cardBorder }}>
            {displayOrders.length}{notExportedOnly && orders.length !== displayOrders.length ? ` / ${orders.length}` : ''} rekod
          </div>
        </div>
      </div>

      {/* ─── Stats Cards ─── (ikut penapis produk / pemilik / saluran) */}
      {(
        <div style={{ marginBottom: '0.6rem', fontSize: '0.78rem', color: textSecondary, display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
          <span>📊 Statistik untuk:</span>
          {[
            notExportedOnly ? '🕒 Semua tarikh' : ({ today: '📅 Hari Ini', yesterday: '📅 Semalam', month: '📅 Bulan Ini', year: '📅 Tahun Ini', all: '📅 Semua tarikh' })[period],
            productFilter !== 'all' && ({ 'sabun-garam': '🧼 Sabun Garam', 'garam-pengasihan': '🧂 Garam Pengasihan', 'kasturi-kijang': '🌿 Kasturi Kijang', digital: '✨ Pengisian / Rawatan' })[productFilter],
            ownerFilter === 'hq' ? '🏢 HQ' : ownerFilter !== 'all' && (() => {
              const m = marketers.find(x => x.id === ownerFilter);
              return m ? `📢 ${m.full_name || m.marketer_code}${m.team_size > 0 ? ' + team' : ''}` : 'Marketer';
            })(),
            spFilterLabel(spFilter, spPages),
            channel !== 'all' && (channel === 'whatsapp' ? '💬 WhatsApp' : '🌐 Web'),
          ].filter(Boolean).map(t => (
            <span key={t} style={{ fontWeight: 700, padding: '0.15rem 0.55rem', borderRadius: '999px', background: subCardBg, border: cardBorder, color: textPrimary }}>{t}</span>
          ))}
          {(productFilter !== 'all' || ownerFilter !== 'all' || spFilter !== 'all' || channel !== 'all') && <button onClick={() => { setProductFilter('all'); setOwnerFilter('all'); setSpFilter('all'); setChannel('all'); }}
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: isLightMode ? '#2563EB' : '#60A5FA', fontSize: '0.75rem', fontWeight: 600 }}>✕ Reset penapis</button>}
        </div>
      )}
      {/* ─── Amaran NinjaVan (banner kekal) ─── */}
      {nvAlerts && (nvAlerts.unpushed.length > 0 || nvAlerts.stale_pickup.length > 0 || nvAlerts.unpaid_cod?.length > 0) && (
        <div onClick={() => setAlertOpen(true)} role="button" style={{
          display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', cursor: 'pointer',
          padding: '0.85rem 1.1rem', borderRadius: '8px', marginBottom: '1rem',
          background: isLightMode ? '#FEF2F2' : 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.45)',
        }}>
          <span style={{ fontSize: '1.2rem' }}>🚨</span>
          <span style={{ fontWeight: 700, color: isLightMode ? '#B91C1C' : '#FCA5A5', fontSize: '0.875rem' }}>Perlu tindakan:</span>
          {nvAlerts.unpushed.length > 0 && (
            <span style={{ fontSize: '0.85rem', color: textPrimary }}>
              <b>{nvAlerts.unpushed.length}</b> order selesai belum dihantar ke NinjaVan &gt; {nvAlerts.unpushed_days} hari
            </span>
          )}
          {nvAlerts.unpushed.length > 0 && nvAlerts.stale_pickup.length > 0 && <span style={{ color: textMuted }}>·</span>}
          {nvAlerts.stale_pickup.length > 0 && (
            <span style={{ fontSize: '0.85rem', color: textPrimary }}>
              <b>{nvAlerts.stale_pickup.length}</b> parcel menunggu pickup &gt; {nvAlerts.stale_pickup_days} hari
            </span>
          )}
          {nvAlerts.unpaid_cod?.length > 0 && (nvAlerts.unpushed.length > 0 || nvAlerts.stale_pickup.length > 0) && <span style={{ color: textMuted }}>·</span>}
          {nvAlerts.unpaid_cod?.length > 0 && (
            <span style={{ fontSize: '0.85rem', color: textPrimary }}>
              <b>{nvAlerts.unpaid_cod.length}</b> COD dah delivered tapi NinjaVan belum bayar &gt; {nvAlerts.unpaid_cod_days} hari (RM {nvAlerts.unpaid_cod_amount.toFixed(2)})
            </span>
          )}
          <span style={{ marginLeft: 'auto', fontSize: '0.8rem', fontWeight: 700, color: isLightMode ? '#B91C1C' : '#FCA5A5' }}>Lihat senarai →</span>
        </div>
      )}

      {/* ─── Pop-up amaran NinjaVan ─── */}
      {alertOpen && nvAlerts && (
        <div onClick={() => setAlertOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '1rem' }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: cardBg, border: isLightMode ? '1px solid #E2E8F0' : '1px solid rgba(255,255,255,0.12)',
            borderRadius: '16px', padding: '1.5rem', maxWidth: '640px', width: '100%', maxHeight: '85vh', overflowY: 'auto',
            boxShadow: '0 25px 60px rgba(0,0,0,0.4)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.25rem' }}>
              <span style={{ fontSize: '1.8rem' }}>🚨</span>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: textPrimary, margin: 0 }}>Order mungkin terlepas pandang</h3>
            </div>
            <p style={{ fontSize: '0.825rem', color: textSecondary, margin: '0 0 1rem' }}>Klik order untuk cari dalam jadual.</p>

            {[
              {
                key: 'unpushed', rows: nvAlerts.unpushed, color: '#F59E0B',
                title: `📦 ${nvAlerts.unpushed.length} order selesai belum dihantar ke NinjaVan (> ${nvAlerts.unpushed_days} hari)`,
                hint: 'Order dah dibayar / COD sah tapi belum di-push. Hantar ke NinjaVan atau semak kenapa tertangguh.',
                line: a => `${a.payment_type === 'cod' ? 'COD' : 'FPX'} · order ${fmtDateTime(a.created_at)} · ${a.days} hari${a.nv_error ? ` · ❌ ${a.nv_error}` : ''}`,
              },
              {
                key: 'stale', rows: nvAlerts.stale_pickup, color: '#EF4444',
                title: `⏳ ${nvAlerts.stale_pickup.length} parcel menunggu pickup (> ${nvAlerts.stale_pickup_days} hari)`,
                hint: 'Dah push tapi rider belum ambil. Semak parcel ada di HQ / hubungi NinjaVan, atau batal & hantar semula.',
                line: a => `${a.tracking} · push ${fmtDateTime(a.pushed_at)} · ${a.days} hari · ${a.status}`,
              },
              {
                key: 'unpaid', rows: nvAlerts.unpaid_cod || [], color: '#DC2626',
                title: `💸 ${(nvAlerts.unpaid_cod || []).length} COD dah delivered tapi NinjaVan belum bayar (> ${nvAlerts.unpaid_cod_days} hari) · RM ${(nvAlerts.unpaid_cod_amount || 0).toFixed(2)}`,
                hint: 'Parcel Delivered tapi tiada dalam mana-mana SOA COD NinjaVan. Tuntut dengan NinjaVan (beri nombor tracking). Lihat juga Pos & COD → 🧾 Rekonsiliasi.',
                line: a => `${a.tracking} · COD RM ${a.cod_amount.toFixed(2)} · delivered ${fmtDateTime(a.delivered_at)} · ${a.days} hari`,
              },
            ].filter(s => s.rows.length).map(s => (
              <div key={s.key} style={{ marginBottom: '1rem' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: s.color, marginBottom: '0.2rem' }}>{s.title}</div>
                <div style={{ fontSize: '0.775rem', color: textMuted, marginBottom: '0.5rem' }}>{s.hint}</div>
                <div style={{ border: cardBorder, borderRadius: '8px', maxHeight: '240px', overflowY: 'auto' }}>
                  {s.rows.map(a => {
                    const body = (
                      <>
                        <div style={{ fontWeight: 600, fontSize: '0.825rem', color: textPrimary }}>
                          {a.name}{a.fighter && <span style={{ marginLeft: 6, fontSize: '0.7rem', color: '#A78BFA' }}>🥊 Fighter</span>}
                          <span style={{ fontWeight: 400, color: textMuted }}> · {a.phone}</span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: textSecondary }}>{s.line(a)}</div>
                      </>
                    );
                    const rowStyle = { display: 'block', width: '100%', textAlign: 'left', padding: '0.55rem 0.75rem', background: 'none', border: 'none', borderBottom: cardBorder, cursor: 'pointer', textDecoration: 'none' };
                    return a.fighter
                      ? <a key={s.key + a.id} href="/dashboard/admin/fighter-orders" style={rowStyle}>{body}</a>
                      : <button key={s.key + a.id} onClick={() => focusOrder(a)} style={rowStyle}>{body}</button>;
                  })}
                </div>
              </div>
            ))}
            <div style={{ textAlign: 'right' }}>
              <button onClick={() => setAlertOpen(false)} style={{ padding: '0.6rem 1.4rem', borderRadius: '8px', fontSize: '0.875rem', fontWeight: 700, cursor: 'pointer', background: '#DC2626', border: 'none', color: '#fff' }}>Faham, tutup</button>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        {[
          { label: 'Order Selesai',    value: stats.total_completed,                          color: '#10B981', icon: '✅' },
          { label: 'Jumlah Sales (RM)', value: `RM ${(stats.total_revenue_rm || 0).toFixed(2)}`, color: '#10B981', icon: '💰' },
          { label: 'Order COD',         value: stats.total_cod,                                color: '#F97316', icon: '📦' },
          { label: 'Order FPX',         value: stats.total_fpx,                                color: '#60A5FA', icon: '💳' },
          { label: 'Pending',           value: stats.total_pending,                            color: '#F59E0B', icon: '⏳' },
          { label: 'Gagal',             value: stats.total_failed,                             color: '#EF4444', icon: '❌' },
        ].map(stat => (
          <div key={stat.label} style={{ background: cardBg, border: cardBorder, borderRadius: '8px', padding: '1rem 1.25rem', boxShadow: isLightMode ? '0 1px 3px rgba(0,0,0,0.05)' : 'none' }}>
            <div style={{ fontSize: '1.3rem', marginBottom: '0.3rem' }}>{stat.icon}</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: stat.color }}>{stat.value}</div>
            <div style={{ fontSize: '0.72rem', color: textMuted, marginTop: '0.15rem' }}>{stat.label}</div>
          </div>
        ))}
      </div>

      {/* ─── Tempoh ─── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div style={{ display: 'flex', background: subCardBg, border: cardBorder, borderRadius: '8px', padding: '3px', opacity: notExportedOnly ? 0.45 : 1 }}>
          {[
            { value: 'today',     label: '📅 Hari Ini' },
            { value: 'yesterday', label: 'Semalam' },
            { value: 'month',     label: 'Bulan Ini' },
            { value: 'year',      label: 'Tahun Ini' },
            { value: 'all',       label: 'Semua' },
          ].map(t => (
            <button key={t.value} onClick={() => setPeriod(t.value)} disabled={notExportedOnly} style={{
              padding: '0.4rem 0.85rem', borderRadius: '6px', fontSize: '0.78rem', border: 'none',
              cursor: notExportedOnly ? 'not-allowed' : 'pointer', fontWeight: period === t.value ? 700 : 500,
              background: period === t.value ? (isLightMode ? '#FFFFFF' : '#1E1B4B') : 'transparent',
              color: period === t.value ? (isLightMode ? '#4F46E5' : '#A5B4FC') : textSecondary,
              boxShadow: period === t.value && isLightMode ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
            }}>{t.label}</button>
          ))}
        </div>
        {notExportedOnly && (
          <span style={{ fontSize: '0.75rem', color: textMuted }}>"Belum Diexport" tunjuk semua tarikh — supaya order lama yang belum dihantar tak tercicir</span>
        )}
      </div>

      {/* ─── Filters ─── */}
      <div style={{
        padding: '1rem', borderRadius: '8px', marginBottom: '1rem',
        background: cardBg, border: cardBorder,
        display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center',
      }}>
        {/* Type Filter */}
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {[
            { value: 'all',      label: '📋 Semua' },
            { value: 'physical', label: '🚚 Produk Fizikal' },
            { value: 'fpx_payment', label: '💳 FPX' },
            { value: 'cod',      label: '📦 COD' },
          ].map(tab => (
            <button key={tab.value} onClick={() => setPaymentTypeFilter(tab.value)} style={{
              padding: '0.45rem 0.9rem', borderRadius: '6px', fontSize: '0.78rem',
              fontWeight: 600, cursor: 'pointer', border: 'none',
              background: paymentTypeFilter === tab.value ? (isLightMode ? '#1D4ED8' : '#3B82F6') : subCardBg,
              color: paymentTypeFilter === tab.value ? '#fff' : textSecondary,
            }}>{tab.label}</button>
          ))}
        </div>

        <div style={{ width: '1px', height: '28px', background: isLightMode ? '#E2E8F0' : 'rgba(255,255,255,0.1)' }} />
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {[
            { value: 'all', label: 'Semua Saluran' },
            { value: 'web', label: '🌐 Web' },
            { value: 'whatsapp', label: '💬 WhatsApp' },
          ].map(t => (
            <button key={t.value} onClick={() => setChannel(t.value)} style={{
              padding: '0.45rem 0.9rem', borderRadius: '6px', fontSize: '0.78rem',
              fontWeight: 600, cursor: 'pointer', border: 'none',
              background: channel === t.value ? '#16A34A' : subCardBg,
              color: channel === t.value ? '#fff' : textSecondary,
            }}>{t.label}</button>
          ))}
        </div>

        <div style={{ width: '1px', height: '28px', background: isLightMode ? '#E2E8F0' : 'rgba(255,255,255,0.1)' }} />

        {/* Status Filter */}
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {[
            { value: 'all',       label: 'Semua Status' },
            { value: 'completed', label: '✅ Selesai' },
            { value: 'pending',   label: '⏳ Pending' },
            { value: 'failed',    label: '❌ Gagal' },
          ].map(tab => (
            <button key={tab.value} onClick={() => setPaymentStatusFilter(tab.value)} style={{
              padding: '0.45rem 0.9rem', borderRadius: '6px', fontSize: '0.78rem',
              fontWeight: 600, cursor: 'pointer', border: 'none',
              background: paymentStatusFilter === tab.value ? (isLightMode ? '#047857' : '#064E3B') : subCardBg,
              color: paymentStatusFilter === tab.value ? (isLightMode ? '#fff' : '#34D399') : textSecondary,
            }}>{tab.label}</button>
          ))}
        </div>

        <div style={{ width: '1px', height: '28px', background: isLightMode ? '#E2E8F0' : 'rgba(255,255,255,0.1)' }} />

        {/* Produk & Pemilik order */}
        <select value={productFilter} onChange={e => setProductFilter(e.target.value)} style={{
          padding: '0.45rem 0.6rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
          background: productFilter !== 'all' ? (isLightMode ? '#EDE9FE' : 'rgba(139,92,246,0.18)') : subCardBg,
          color: productFilter !== 'all' ? (isLightMode ? '#6D28D9' : '#C4B5FD') : textSecondary,
          border: isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)',
        }}>
          <option value="all">📦 Semua Produk</option>
          <option value="sabun-garam">🧼 Sabun Garam</option>
          <option value="garam-pengasihan">🧂 Garam Pengasihan</option>
          <option value="kasturi-kijang">🌿 Kasturi Kijang</option>
          <option value="digital">✨ Pengisian / Rawatan</option>
        </select>
        <select value={spFilter} onChange={e => setSpFilter(e.target.value)} title="Tapis ikut salespage tempat order dibuat (order WhatsApp tidak termasuk)" style={{
          padding: '0.45rem 0.6rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', maxWidth: '240px',
          background: spFilter !== 'all' ? (isLightMode ? '#DBEAFE' : 'rgba(59,130,246,0.18)') : subCardBg,
          color: spFilter !== 'all' ? (isLightMode ? '#1D4ED8' : '#93C5FD') : textSecondary,
          border: isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)',
        }}>
          <option value="all">🧭 Semua SP</option>
          {SP_FILTER_GROUPS.map(g => (
            <optgroup key={g.label} label={g.label}>
              {g.items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </optgroup>
          ))}
          {spPages.length > 0 && (
            <optgroup label="🧩 SP Generator">
              {spPages.map(p => <option key={p.slug} value={`s:${p.slug}`}>/s/{p.slug} — {p.title}</option>)}
            </optgroup>
          )}
        </select>
        <select value={ownerFilter} onChange={e => setOwnerFilter(e.target.value)} style={{
          padding: '0.45rem 0.6rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', maxWidth: '230px',
          background: ownerFilter !== 'all' ? (isLightMode ? '#FEF3C7' : 'rgba(245,158,11,0.15)') : subCardBg,
          color: ownerFilter !== 'all' ? (isLightMode ? '#92400E' : '#FCD34D') : textSecondary,
          border: isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)',
        }}>
          <option value="all">👥 Semua (HQ + Marketer)</option>
          <option value="hq">🏢 HQ sahaja</option>
          {[...marketers]
            .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''))
            .filter(m => !m.team_leader_id || !marketers.some(l => l.id === m.team_leader_id))
            .flatMap(m => [m, ...marketers.filter(t => t.team_leader_id === m.id)])
            .map(m => (
              <option key={m.id} value={m.id}>
                {m.team_leader_id ? '   ↳ ' : '📢 '}{m.full_name || m.marketer_code}{m.team_size > 0 ? ' (+ team)' : ''}{m.is_active === false ? ' — tak aktif' : ''}
              </option>
            ))}
        </select>
        <select value={printFilter} onChange={e => setPrintFilter(e.target.value)} title="Tapis parcel NinjaVan ikut waybill dah dicetak atau belum" style={{
          padding: '0.45rem 0.6rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
          background: printFilter !== 'all' ? (isLightMode ? '#FEE2E2' : 'rgba(220,38,38,0.15)') : subCardBg,
          color: printFilter !== 'all' ? (isLightMode ? '#B91C1C' : '#FCA5A5') : textSecondary,
          border: isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)',
        }}>
          <option value="all">🖨️ Semua Waybill</option>
          <option value="unprinted">⬜ Belum Print</option>
          <option value="printed">✅ Dah Print (14 hari)</option>
          <option value="printed_today">✅ Dah Print — Hari Ini</option>
          <option value="printed_yesterday">✅ Dah Print — Semalam</option>
        </select>
        <button onClick={() => setProblemOnly(v => !v)} title="Order belum dihantar yang gagal push ke NinjaVan atau maklumat penghantaran bermasalah (90 hari)" style={{
          padding: '0.45rem 0.7rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
          background: problemOnly ? '#EF4444' : (problemCount ? (isLightMode ? '#FEE2E2' : 'rgba(220,38,38,0.15)') : subCardBg),
          color: problemOnly ? '#FFFFFF' : (problemCount ? (isLightMode ? '#B91C1C' : '#FCA5A5') : textSecondary),
          border: problemCount || problemOnly ? '1px solid #EF4444' : (isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)'),
        }}>
          ❌ Perlu dibetulkan ({problemCount})
        </button>
        <button onClick={() => setDupOnly(v => !v)} title="Pelanggan sama (no. telefon) order produk sama dalam 7 hari — COD dibatalkan automatik, FPX ditanda untuk semakan / refund" style={{
          padding: '0.45rem 0.7rem', borderRadius: '6px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
          background: dupOnly ? '#F59E0B' : subCardBg,
          color: dupOnly ? '#FFFFFF' : (dupCount ? (isLightMode ? '#92400E' : '#FCD34D') : textSecondary),
          border: dupCount || dupOnly ? '1px solid #F59E0B' : (isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)'),
        }}>
          🔁 Duplikat ({dupCount})
        </button>

        <input
          type="text"
          placeholder="Cari nama, no. telefon atau alamat (semua tarikh)..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          style={{
            flex: 1, minWidth: '200px', padding: '0.55rem 0.85rem',
            background: subCardBg,
            border: isLightMode ? '1px solid #CBD5E1' : '1px solid rgba(255,255,255,0.12)',
            borderRadius: '6px', color: textPrimary, fontSize: '0.85rem', outline: 'none',
          }}
        />
      </div>

      {searchTerm.trim() && (
        <div style={{ marginBottom: '0.75rem', fontSize: '0.78rem', color: textSecondary }}>
          🔎 Carian merangkumi <strong>semua tarikh</strong> (penapis tempoh diabaikan untuk senarai). Penapis produk, pemilik &amp; SP masih dikenakan.
        </div>
      )}

      {/* ─── Export Hint ─── */}
      {paymentTypeFilter === 'physical' && paymentStatusFilter === 'completed' && (
        <div style={{
          padding: '0.65rem 1rem', borderRadius: '8px', marginBottom: '1rem',
          background: isLightMode ? '#EFF6FF' : 'rgba(37,99,235,0.08)',
          border: isLightMode ? '1px solid #BFDBFE' : '1px solid rgba(37,99,235,0.25)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem',
        }}>
          <span style={{ fontSize: '0.825rem', color: isLightMode ? '#1D4ED8' : '#93C5FD' }}>
            💡 <strong>Tip:</strong> Tick semua checkbox di bawah → klik "Export Terpilih" untuk export semua order ni ke NinjaVan.
          </span>
        </div>
      )}

      {/* ─── Bulk Action Bar ─── */}
      {someSelected && (
        <div style={{
          padding: '0.75rem 1rem', borderRadius: '8px', marginBottom: '1rem',
          background: isLightMode ? '#F0FDF4' : 'rgba(16,185,129,0.06)',
          border: isLightMode ? '1px solid #A7F3D0' : '1px solid rgba(16,185,129,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: '0.875rem', fontWeight: 600, color: isLightMode ? '#065F46' : '#6EE7B7' }}>
            {selectedIds.size} order dipilih
          </span>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button onClick={() => setSelectedIds(new Set())} style={{
              padding: '0.45rem 0.9rem', borderRadius: '6px', fontSize: '0.78rem',
              fontWeight: 600, cursor: 'pointer', background: subCardBg, border: cardBorder, color: textSecondary,
            }}>Batalkan Pilihan</button>

            {/* Export selected */}
            <button
              onClick={() => handleExport([...selectedIds])}
              disabled={exporting}
              style={{
                padding: '0.45rem 1rem', borderRadius: '6px', fontSize: '0.78rem',
                fontWeight: 700, cursor: exporting ? 'not-allowed' : 'pointer',
                background: '#2563EB', border: 'none', color: '#fff',
                opacity: exporting ? 0.7 : 1,
              }}
            >
              {exporting ? '⏳...' : `📦 Export ${selectedIds.size} ke NinjaVan`}
            </button>

            {/* NinjaVan API — hantar & cetak waybill */}
            <button
              onClick={() => handlePushNv([...selectedIds])}
              disabled={nvPushing}
              style={{
                padding: '0.45rem 1rem', borderRadius: '6px', fontSize: '0.78rem',
                fontWeight: 700, cursor: nvPushing ? 'not-allowed' : 'pointer',
                background: '#DC2626', border: 'none', color: '#fff',
                opacity: nvPushing ? 0.7 : 1,
              }}
            >
              {nvPushing ? '⏳...' : `🚀 Hantar ${selectedIds.size} ke NinjaVan`}
            </button>
            <button
              onClick={() => handlePrintWaybill([...selectedIds])}
              style={{
                padding: '0.45rem 1rem', borderRadius: '6px', fontSize: '0.78rem',
                fontWeight: 700, cursor: 'pointer',
                background: subCardBg, border: cardBorder, color: textPrimary,
              }}
            >
              🖨️ Cetak Waybill
            </button>

            {/* Delete selected */}
            <button
              onClick={() => setConfirmDelete(true)}
              disabled={deleting}
              style={{
                padding: '0.45rem 1rem', borderRadius: '6px', fontSize: '0.78rem',
                fontWeight: 700, cursor: deleting ? 'not-allowed' : 'pointer',
                background: '#DC2626', border: 'none', color: '#fff',
                opacity: deleting ? 0.7 : 1,
              }}
            >
              {deleting ? 'Memadam...' : `🗑️ Padam ${selectedIds.size}`}
            </button>
          </div>
        </div>
      )}

      {/* ─── Confirm Delete Dialog ─── */}
      {confirmDelete && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
          <div style={{
            background: isLightMode ? '#FFFFFF' : '#10131A',
            border: isLightMode ? '1px solid #E2E8F0' : '1px solid rgba(255,255,255,0.12)',
            borderRadius: '16px', padding: '2rem', maxWidth: '400px', width: '90%', textAlign: 'center',
            boxShadow: '0 25px 60px rgba(0,0,0,0.4)',
          }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>⚠️</div>
            <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: textPrimary, marginBottom: '0.5rem' }}>
              Padam {selectedIds.size} Order?
            </h3>
            <p style={{ fontSize: '0.875rem', color: textSecondary, marginBottom: '1.5rem', lineHeight: 1.6 }}>
              Tindakan ini tidak boleh dibatalkan. Order yang dipadam tidak akan boleh dipulihkan.
              Parcel NinjaVan yang belum diambil kurier akan dibatalkan sekali; order yang parcelnya dah diambil kurier tidak akan dipadam.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button onClick={() => setConfirmDelete(false)} style={{ padding: '0.65rem 1.5rem', borderRadius: '8px', fontSize: '0.875rem', fontWeight: 600, cursor: 'pointer', background: subCardBg, border: cardBorder, color: textPrimary }}>Batal</button>
              <button onClick={handleDelete} style={{ padding: '0.65rem 1.5rem', borderRadius: '8px', fontSize: '0.875rem', fontWeight: 700, cursor: 'pointer', background: '#DC2626', border: 'none', color: '#fff' }}>Ya, Padam</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Table ─── */}
      <div style={{ background: cardBg, borderRadius: '8px', border: cardBorder, padding: '1.25rem', overflowX: 'auto' }}>
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '3rem 0', flexDirection: 'column', gap: '0.75rem' }}>
            <div className="spinner" style={{ width: '32px', height: '32px', borderColor: 'rgba(59,130,246,0.2)', borderTopColor: '#3B82F6' }} />
            <span style={{ color: textSecondary, fontSize: '0.85rem' }}>Memuatkan senarai order...</span>
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.825rem', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: isLightMode ? '1px solid #E2E8F0' : '1px solid rgba(255,255,255,0.08)' }}>
                <th style={{ padding: '0.7rem 0.5rem', width: '32px' }}>
                  <input type="checkbox" checked={allSelected} onChange={toggleSelectAll}
                    style={{ cursor: 'pointer', width: '15px', height: '15px', accentColor: '#3B82F6' }} />
                </th>
                {['Pelanggan', 'Telefon', 'Produk', 'Jumlah', 'Alamat', 'Bayaran', 'NinjaVan', 'Tindakan', 'Tarikh'].map(h => (
                  <th key={h} style={{ padding: '0.7rem 0.5rem', color: textSecondary, fontWeight: 700, fontSize: '0.7rem', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayOrders.map(order => {
                const isSelected = selectedIds.has(order.id);
                const isExported = !!order.ninjavan_exported_at;
                return (
                  <tr key={order.id} style={{
                    borderBottom: isLightMode ? '1px solid #F1F5F9' : '1px solid rgba(255,255,255,0.04)',
                    background: isSelected ? (isLightMode ? 'rgba(59,130,246,0.06)' : 'rgba(59,130,246,0.08)') : 'transparent',
                    transition: 'background 0.1s',
                  }}>

                    {/* Checkbox */}
                    <td style={{ padding: '0.85rem 0.5rem' }}>
                      <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(order.id)}
                        style={{ cursor: 'pointer', width: '15px', height: '15px', accentColor: '#3B82F6' }} />
                    </td>

                    {/* Pelanggan */}
                    <td style={{ padding: '0.85rem 0.5rem', minWidth: '140px' }}>
                      <div style={{ fontWeight: 700, color: textPrimary, fontSize: '0.875rem' }}>
                        {order.full_name}
                        {order.marketer_id && marketers.find(m => m.id === order.marketer_id) && (
                          <span style={{ 
                            fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px',
                            background: 'rgba(124, 58, 237, 0.15)', color: isLightMode ? '#6D28D9' : '#A78BFA', fontWeight: 700,
                            marginLeft: '0.5rem', display: 'inline-block'
                          }}>
                            📢 {marketers.find(m => m.id === order.marketer_id).marketer_code || 'Marketer'}
                          </span>
                        )}
                      </div>
                      {order.source && (
                        <div style={{ fontSize: '0.65rem', color: textMuted, marginTop: '0.15rem' }}>
                          Dari: <span style={{ fontWeight: 600 }}>{order.source}</span>
                        </div>
                      )}
                    </td>

                    {/* Telefon */}
                    <td style={{ padding: '0.85rem 0.5rem', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 600, color: textPrimary }}>{order.phone}</div>
                    </td>

                    {/* Produk */}
                    <td style={{ padding: '0.85rem 0.5rem', minWidth: '120px' }}>
                      <div style={{ marginBottom: '0.3rem' }}>
                        <TypeBadge type={order.payment_type} />
                        {order.order_channel === 'whatsapp' && (
                        <span title={order.order_origin === 'fb_ads' ? 'Order WhatsApp — pelanggan dari FB Ads' : order.order_origin === 'repeat' ? 'Order WhatsApp — pelanggan repeat' : 'Order WhatsApp'} style={{
                          fontSize: '0.65rem', padding: '0.15rem 0.45rem', borderRadius: '8px', marginLeft: '0.35rem', whiteSpace: 'nowrap',
                          background: 'rgba(37,211,102,0.12)', border: '1px solid rgba(37,211,102,0.35)', color: '#16A34A', fontWeight: 700,
                        }}>💬 WhatsApp{order.order_origin === 'fb_ads' ? ' · FB Ads' : order.order_origin === 'repeat' ? ' · Repeat' : ''}</span>
                      )}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: textSecondary, fontWeight: 600 }}>
                        {order.produk_label || '—'}
                      </div>
                    </td>

                    {/* Jumlah */}
                    <td style={{ padding: '0.85rem 0.5rem', whiteSpace: 'nowrap' }}>
                      {order.amount_paid ? (
                        <span style={{ fontSize: '0.875rem', fontWeight: 800, color: '#10B981' }}>
                          RM {parseFloat(order.amount_paid).toFixed(2)}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.72rem', color: textMuted, fontStyle: 'italic' }}>—</span>
                      )}
                    </td>

                    {/* Alamat */}
                    <td style={{ padding: '0.85rem 0.5rem', minWidth: '160px', maxWidth: '200px' }}>
                      {order.address ? (
                        <div style={{ fontSize: '0.78rem', color: textSecondary, lineHeight: 1.5 }}>
                          📍 {order.address}
                        </div>
                      ) : (
                        <span style={{ fontSize: '0.72rem', color: textMuted, fontStyle: 'italic' }}>
                          {order.payment_type === 'fpx_payment' ? 'Digital' : '—'}
                        </span>
                      )}
                      <ShippingIssues order={order} compact />
                    </td>

                    {/* Status Bayaran */}
                    <td style={{ padding: '0.85rem 0.5rem' }}>
                      <StatusBadge status={order.payment_status} />
                      {(order.duplicate_of || order.duplicate_note) && (
                        <div style={{ marginTop: '0.35rem', maxWidth: '190px', padding: '0.3rem 0.45rem', borderRadius: '6px', fontSize: '0.64rem', lineHeight: 1.4,
                          background: isLightMode ? '#FEF3C7' : 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.45)', color: isLightMode ? '#92400E' : '#FCD34D' }}>
                          <div style={{ fontWeight: 800 }}>🔁 Duplikat{order.payment_status === 'cancelled' ? ' — auto batal' : ' — semak refund'}</div>
                          <div style={{ whiteSpace: 'normal' }}>{order.duplicate_note}</div>
                          <button onClick={() => handleRestoreDuplicate(order)} style={{ marginTop: '0.25rem', padding: '0.15rem 0.4rem', borderRadius: '5px', fontSize: '0.62rem', fontWeight: 700, cursor: 'pointer',
                            background: 'transparent', border: '1px solid currentColor', color: 'inherit' }}>
                            ↺ Bukan duplikat
                          </button>
                        </div>
                      )}
                      {order.payment_type === 'fpx_payment' && order.chip_bill_id && (
                        <div style={{ fontSize: '0.6rem', color: textMuted, marginTop: '0.3rem', fontFamily: 'monospace' }}>
                          #{order.chip_bill_id.substring(0, 10)}...
                        </div>
                      )}
                    </td>

                    {/* Status NinjaVan — parcel API (webhook) dahulu, kemudian export CSV */}
                    <td style={{ padding: '0.85rem 0.5rem', whiteSpace: 'nowrap' }}>
                      {order.nv && NV_GROUPS[order.nv.group] ? (() => {
                        const g = order.nv.status === 'Pickup Exception' && order.nv.group === 'pending_pickup'
                          ? { label: 'Pickup Dijadual Semula', color: '#F59E0B', icon: '🔁' } : NV_GROUPS[order.nv.group];
                        return (
                          <div title={order.nv.error || order.nv.event || order.nv.status}>
                            <span style={{
                              fontSize: '0.68rem', padding: '0.2rem 0.5rem', borderRadius: '8px',
                              background: `${g.color}1A`, border: `1px solid ${g.color}55`, color: g.color, fontWeight: 700,
                            }}>{g.icon} {g.label}</span>
                            {order.nv.tracking_number && (
                              <div style={{ fontSize: '0.62rem', color: textSecondary, marginTop: '0.25rem', fontFamily: 'monospace' }}>{order.nv.tracking_number}</div>
                            )}
                            <div style={{ fontSize: '0.6rem', color: textMuted, marginTop: '0.1rem', maxWidth: '170px', whiteSpace: 'normal' }}>
                              {order.nv.error ? order.nv.error.slice(0, 90) : `${order.nv.event && order.nv.event !== order.nv.status ? `${order.nv.event} · ` : ''}${fmtDateTime(order.nv.last_event_at)}`}
                            </div>
                            {nvActive(order) && (
                              <div style={{ fontSize: '0.6rem', fontWeight: 700, marginTop: '0.2rem', color: order.nv.printed_at ? '#10B981' : '#D97706' }}
                                title={order.nv.printed_at ? `Dicetak ${order.nv.print_count}x` : 'Waybill belum dicetak'}>
                                {order.nv.printed_at
                                  ? `🖨️ Dah print · ${fmtDateTime(order.nv.printed_at)}${order.nv.print_count > 1 ? ` (${order.nv.print_count}x)` : ''}`
                                  : '⬜ Belum print'}
                              </div>
                            )}
                          </div>
                        );
                      })() : isExported ? (
                        <div>
                          <span style={{
                            fontSize: '0.68rem', padding: '0.2rem 0.5rem', borderRadius: '8px',
                            background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.25)',
                            color: '#10B981', fontWeight: 700,
                          }}>✅ Dah Export</span>
                          <div style={{ fontSize: '0.6rem', color: textMuted, marginTop: '0.2rem' }}>
                            {formatDate(order.ninjavan_exported_at)}
                          </div>
                        </div>
                      ) : (
                        <span style={{
                          fontSize: '0.68rem', padding: '0.2rem 0.5rem', borderRadius: '8px',
                          background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)',
                          color: '#F59E0B', fontWeight: 600,
                        }}>🆕 Belum</span>
                      )}
                    </td>

                    {/* Tindakan */}
                    <td style={{ padding: '0.85rem 0.5rem' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {canEditShipping(order) && (
                          <button onClick={() => setEditing(order)} title="Betulkan nama / telefon / alamat & hantar semula ke NinjaVan" style={{
                            display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.3rem 0.55rem', borderRadius: '6px',
                            background: order.nv_error || order.ship_check?.errors?.length ? '#EF4444' : order.ship_check ? 'rgba(245,158,11,0.12)' : 'transparent',
                            border: `1px solid ${order.nv_error || order.ship_check?.errors?.length ? '#EF4444' : order.ship_check ? 'rgba(245,158,11,0.5)' : (isLightMode ? '#CBD5E1' : 'rgba(255,255,255,0.15)')}`,
                            color: order.nv_error || order.ship_check?.errors?.length ? '#FFFFFF' : order.ship_check ? '#D97706' : textSecondary,
                            fontWeight: 700, fontSize: '0.68rem', cursor: 'pointer', whiteSpace: 'nowrap',
                          }}>✏️ Betulkan</button>
                        )}
                        {order.payment_type === 'fpx_payment' && ['pending', 'failed'].includes(order.payment_status) && (
                          <button
                            onClick={() => handleMarkPaid(order)}
                            disabled={payingId === order.id}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                              padding: '0.3rem 0.55rem', borderRadius: '6px',
                              background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)',
                              color: '#10B981', fontWeight: 700, fontSize: '0.68rem',
                              cursor: payingId === order.id ? 'wait' : 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            {payingId === order.id ? '...' : '✅ Mark as Paid'}
                          </button>
                        )}
                        {order.phone && (
                          <a
                            href={`https://wa.me/${order.phone.replace(/[^0-9]/g, '').replace(/^0/, '60')}`}
                            target="_blank" rel="noopener noreferrer"
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '0.35rem',
                              padding: '0.35rem 0.65rem', borderRadius: '6px',
                              background: '#25D366', color: '#fff',
                              fontWeight: 700, fontSize: '0.72rem',
                              textDecoration: 'none', whiteSpace: 'nowrap',
                              boxShadow: '0 2px 6px rgba(37,211,102,0.3)',
                            }}
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                            </svg>
                            WA
                          </a>
                        )}
                        {canPushNv(order) && (
                          <button
                            onClick={() => handlePushNv([order.id])}
                            disabled={nvPushing}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                              padding: '0.3rem 0.55rem', borderRadius: '6px',
                              background: 'rgba(220,38,38,0.1)', border: '1px solid rgba(220,38,38,0.3)',
                              color: '#DC2626', fontWeight: 700, fontSize: '0.68rem',
                              cursor: nvPushing ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            🚀 Hantar NV
                          </button>
                        )}
                        {nvActive(order) && (
                          <button
                            onClick={() => handlePrintWaybill([order.id])}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                              padding: '0.3rem 0.55rem', borderRadius: '6px',
                              background: subCardBg, border: cardBorder,
                              color: textPrimary, fontWeight: 700, fontSize: '0.68rem',
                              cursor: 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            🖨️ Waybill
                          </button>
                        )}
                        {order.nv?.group === 'pending_pickup' && (
                          <button
                            onClick={() => handleCancelNv(order)}
                            disabled={nvBusyId === order.id}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                              padding: '0.3rem 0.55rem', borderRadius: '6px',
                              background: 'rgba(148,163,184,0.1)', border: '1px solid rgba(148,163,184,0.3)',
                              color: '#94A3B8', fontWeight: 700, fontSize: '0.68rem',
                              cursor: nvBusyId === order.id ? 'wait' : 'pointer', whiteSpace: 'nowrap',
                            }}
                          >
                            {nvBusyId === order.id ? '...' : '✖ Batal NV'}
                          </button>
                        )}
                        <button
                          onClick={() => handleExport([order.id])}
                          disabled={exporting}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                            padding: '0.3rem 0.55rem', borderRadius: '6px',
                            background: 'rgba(37,99,235,0.1)', border: '1px solid rgba(37,99,235,0.25)',
                            color: '#3B82F6', fontWeight: 700, fontSize: '0.68rem',
                            cursor: exporting ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                          }}
                        >
                          📦 CSV
                        </button>

                        {/* Return button — COD + completed + not yet returned */}
                        {order.payment_type === 'cod' && order.payment_status === 'completed' && (
                          order.returned_at ? (
                            <span style={{
                              fontSize: '0.65rem', padding: '0.2rem 0.5rem', borderRadius: '6px',
                              background: 'rgba(96,165,250,0.1)', border: '1px solid rgba(96,165,250,0.25)',
                              color: '#60A5FA', fontWeight: 700, whiteSpace: 'nowrap',
                            }}>
                              ↩️ Returned
                            </span>
                          ) : (
                            <button
                              onClick={() => handleReturn(order.id, order.full_name)}
                              disabled={returningId === order.id}
                              style={{
                                display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                                padding: '0.3rem 0.55rem', borderRadius: '6px',
                                background: 'rgba(96,165,250,0.1)', border: '1px solid rgba(96,165,250,0.25)',
                                color: '#60A5FA', fontWeight: 700, fontSize: '0.68rem',
                                cursor: returningId === order.id ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                              }}
                            >
                              {returningId === order.id ? '...' : '🔄 Return'}
                            </button>
                          )
                        )}

                        <button
                          onClick={() => { setSelectedIds(new Set([order.id])); setConfirmDelete(true); }}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '0.25rem',
                            padding: '0.3rem 0.55rem', borderRadius: '6px',
                            background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)',
                            color: '#EF4444', fontWeight: 700, fontSize: '0.68rem',
                            cursor: 'pointer', whiteSpace: 'nowrap',
                          }}
                        >
                          🗑️ Padam
                        </button>
                      </div>
                    </td>

                    {/* Tarikh */}
                    <td style={{ padding: '0.85rem 0.5rem', color: textMuted, fontSize: '0.775rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 600, color: textSecondary }}>{formatDate(order.created_at)}</div>
                      <div style={{ fontSize: '0.675rem' }}>{formatTime(order.created_at)}</div>
                    </td>
                  </tr>
                );
              })}

              {displayOrders.length === 0 && !loading && (
                <tr>
                  <td colSpan={10} style={{ padding: '3rem 0', textAlign: 'center', color: textMuted, fontSize: '0.85rem' }}>
                    {problemOnly ? '✅ Tiada order yang perlu dibetulkan.' : notExportedOnly && orders.length > 0
                      ? '✅ Semua order dalam tempoh ini sudah diexport.'
                      : 'Tiada rekod order lagi.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <EditShippingModal
          order={editing}
          save={saveShipping}
          onClose={() => setEditing(null)}
          onDone={msg => { if (msg) showToast(msg, 'success'); fetchOrders(); fetchProblemCount(); }}
          canPush={editing.payment_status === 'completed'}
          t={{ cardBg, subBg: subCardBg, border: cardBorder, text: textPrimary, text2: textSecondary, muted: textMuted, ff: 'var(--font-inter), -apple-system, sans-serif' }}
        />
      )}
    </div>
  );
}
