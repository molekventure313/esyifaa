import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseAmount, calcCOGS as calcCOGSShared } from '@/lib/marketer-calc';
import { ownerScope } from '@/lib/team';
import { attachActualPostage } from '@/lib/ninjavan/postage';
import { selectAll } from '@/lib/supabase/fetch-all';
import { COST_SKUS, sabunUnitCost, garamUnitCost } from '@/lib/products';

export async function GET(req) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

    const adminClient = createAdminClient();
    const { data: profile } = await adminClient.from('profiles').select('role, full_name').eq('id', user.id).single();
    if (!profile || profile.role !== 'marketer') {
       return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const period = searchParams.get('period') || 'today';

    // Build date range — Malaysia UTC+8
    const DAY_MS  = 86400000;
    const myNow   = new Date(Date.now() + 8 * 3600 * 1000);
    const todayStr = myNow.toISOString().split('T')[0];

    let dateFrom = null;
    let dateTo   = null;

    if (period === 'today') {
      dateFrom = `${todayStr}T00:00:00+08:00`;
      dateTo   = `${todayStr}T23:59:59+08:00`;
    } else if (period === 'yesterday') {
      const yest = new Date(myNow.getTime() - DAY_MS);
      const yStr = yest.toISOString().split('T')[0];
      dateFrom = `${yStr}T00:00:00+08:00`;
      dateTo   = `${yStr}T23:59:59+08:00`;
    } else if (period === 'week') {
      // Last 7 days — konsisten dgn semua route lain
      const wStr = new Date(Date.now() - 6 * DAY_MS).toISOString().split('T')[0];
      dateFrom = `${wStr}T00:00:00+08:00`;
      dateTo   = `${todayStr}T23:59:59+08:00`;
    } else if (period === 'month') {
      const mStr = `${myNow.getUTCFullYear()}-${String(myNow.getUTCMonth() + 1).padStart(2, '0')}-01`;
      dateFrom = `${mStr}T00:00:00+08:00`;
      dateTo   = `${todayStr}T23:59:59+08:00`;
    }
    // 'all' → no date filter

    // Ketua: order & ads sendiri + teamsale. Teamsale: sendiri sahaja.
    const scope = await ownerScope(adminClient, user.id);

    // Build queries — select all fields needed for COGS + parseAmount
    // Pembina query (paginasi — Supabase hadkan 1000 baris satu query)
    const subsQ = () => {
      let q = adminClient
        .from('submissions')
        .select('id, marketer_id, amount_paid, notes, problem, source, qty, payment_type, full_name, phone, payment_status, order_channel, returned_at, created_at')
        .in('marketer_id', scope.ids)
        .in('payment_type', ['fpx_payment', 'cod'])
        .order('created_at', { ascending: false });
      if (dateFrom) q = q.gte('created_at', dateFrom);
      if (dateTo)   q = q.lte('created_at', dateTo);
      return q;
    };

    const adsQ = () => {
      let q = adminClient
        .from('ads_spend')
        .select('marketer_id, amount, spend_date')
        .in('marketer_id', scope.ids);
      if (dateFrom) q = q.gte('spend_date', dateFrom.split('T')[0]);
      if (dateTo)   q = q.lte('spend_date', dateTo.split('T')[0]);
      return q;
    };

    // Fetch submissions, ads, and product costs in parallel
    const [{ data: submissions }, { data: adsSpend }, stockRes] = await Promise.all([
      selectAll(subsQ),
      selectAll(adsQ),
      adminClient.from('stock_summary').select('sku, avg_cost_per_unit').in('sku', COST_SKUS),
    ]);

    const subs = await attachActualPostage(adminClient, submissions || []);   // caj pos sebenar NinjaVan
    const ads  = adsSpend  || [];

    // Build cost map
    const stockMap    = {};
    (stockRes.data || []).forEach(s => { stockMap[s.sku] = parseFloat(s.avg_cost_per_unit || 0); });
    const sabunCost   = sabunUnitCost(stockMap);   // sabun + kotak
    const kasturiCost = stockMap['KKE-01']   || 0;
    const garamCost   = garamUnitCost(stockMap);   // garam + stiker

    // COGS calculator — sabun + kasturi + garam + postage
    const calcCOGS = (arr) => calcCOGSShared(arr, { sabunCost, kasturiCost, garamCost });

    // Completed orders only untuk calculations
    const completedSubs = subs.filter(s => s.payment_status === 'completed' && !s.returned_at);   // order return tak dikira
    const totalOrders   = completedSubs.length;
    const totalRevenue  = parseFloat(completedSubs.reduce((sum, s) => sum + parseAmount(s), 0).toFixed(2));
    const totalAdsSpend = parseFloat(ads.reduce((sum, a) => sum + (parseFloat(a.amount) || 0), 0).toFixed(2));
    const totalCOGS     = calcCOGS(completedSubs);
    const profit        = parseFloat((totalRevenue - totalAdsSpend - totalCOGS).toFixed(2));

    // Recent orders — completed only, dengan parsed amount
    const recentOrders = completedSubs
      .slice(0, 10)
      .map(s => ({ ...s, amount: parseAmount(s), owner_name: s.marketer_id !== user.id ? scope.names[s.marketer_id] : null }));

    // Sales by source — guna parseAmount untuk revenue yang betul
    const sourceMap = {};
    completedSubs.forEach(s => {
      const src = s.source || 'Lain-lain';
      if (!sourceMap[src]) sourceMap[src] = { source: src, count: 0, revenue: 0 };
      sourceMap[src].count   += 1;
      sourceMap[src].revenue += parseAmount(s);
    });
    const salesBySource = Object.values(sourceMap)
      .sort((a, b) => b.revenue - a.revenue)
      .map(sp => ({ ...sp, revenue: parseFloat(sp.revenue.toFixed(2)) }));

    // Sales ikut saluran — Web (borang SP) vs WhatsApp (Order WhatsApp)
    const channels = ['web', 'whatsapp'].map(ch => {
      const arr = completedSubs.filter(s => (s.order_channel === 'whatsapp' ? 'whatsapp' : 'web') === ch);
      return { channel: ch, orders: arr.length, revenue: parseFloat(arr.reduce((t, s) => t + parseAmount(s), 0).toFixed(2)) };
    });

    // Pecahan Sendiri | Team (ketua sahaja)
    const ownerBreakdown = scope.team.length ? scope.ids.map(id => {
      const arr = completedSubs.filter(s => s.marketer_id === id);
      const adsAmt = ads.filter(a => a.marketer_id === id).reduce((t, a) => t + (parseFloat(a.amount) || 0), 0);
      const rev = arr.reduce((t, s) => t + parseAmount(s), 0);
      return {
        id, name: scope.names[id], is_self: id === user.id,
        orders: arr.length, revenue: parseFloat(rev.toFixed(2)),
        profit: parseFloat((rev - adsAmt - calcCOGS(arr)).toFixed(2)),
      };
    }) : [];

    return NextResponse.json({
      success: true,
      data: {
        channels,
        ownerBreakdown,
        profile,
        totalOrders,
        totalRevenue,
        totalAdsSpend,
        totalCOGS,
        profit,
        recentOrders,
        salesBySource,
      }
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

