/**
 * Senarai tuntutan NinjaVan — parcel dicaj lebih kerana timbangan salah.
 * Baca SEMUA fail SOA dalam bucket 'ninjavan-soa' (fail SOA biasa + audit/ dari skrip docs/ninjavan-soa-audit-berat.gs),
 * buang baris berulang, dan senaraikan parcel yang caj posnya melebihi kadar untuk berat produk kita.
 *
 * Kadar NinjaVan (dari SOA): Semenanjung (WMSIA) RM4.50 rata sampai 3kg, kemudian ~+RM0.80/kg;
 * Sabah/Sarawak/Labuan (EMSIA) RM13 ≤1kg, RM23 1–2kg. SST 6% atas caj.
 * Produk kita paling berat ~1.2kg (4 pek garam + sabun) → Semenanjung > RM4.50 / EMSIA > 2kg = timbangan salah.
 *
 * Guna:  node scripts/ninjavan-weight-claims.cjs [fail-output.xlsx] [--from=2026-09-01]
 */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
for (const l of fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const { createClient } = require('@supabase/supabase-js');
const XLSX = require('xlsx');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const args = process.argv.slice(2);
const OUT = args.find(a => !a.startsWith('--')) || `tuntutan-ninjavan-berat-${new Date().toISOString().slice(0, 10)}.xlsx`;
const FROM = (args.find(a => a.startsWith('--from=')) || '--from=2026-09-01').slice(7);   // order sabun pertama 9/9/2026
const BUCKET = 'ninjavan-soa';
const WM_FLAT = 4.5, SST = 0.06;
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

const toDate = v => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (v > 20000000) { const s = String(Math.trunc(v)); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; }
    const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : null;
  }
  const m = String(v).match(/^(\d{4})-?(\d{2})-?(\d{2})/) || String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return String(v).slice(0, 10);
  return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
};

async function listAll(prefix) {
  const out = [];
  const { data: dirs, error } = await db.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw new Error(error.message);
  for (const d of dirs || []) {
    const p = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.id === null || d.metadata === null) out.push(...await listAll(p));     // folder
    else if (/\.(xlsx|xls|csv)$/i.test(d.name)) out.push(p);
  }
  return out;
}

(async () => {
  const files = await listAll('');
  const rows = [], noWeight = [], seen = new Set();
  let scanned = 0;
  for (const f of files) {
    const { data: blob, error } = await db.storage.from(BUCKET).download(f);
    if (error) { console.warn('Gagal muat turun', f, error.message); continue; }
    const wb = XLSX.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' });
    for (const sn of wb.SheetNames) {
      const A = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true });
      const hi = A.findIndex(x => Array.isArray(x) && x.some(c => /tracking/i.test(String(c))));
      if (hi < 0) continue;
      const H = A[hi].map(String);
      const col = re => H.findIndex(h => re.test(h));
      const c = {
        tn: col(/tracking/i), w: col(/weight/i), zone: col(/billing zone/i), l1: col(/^L1 Name/i), df: col(/delivery fee/i),
        fee: col(/^COD Fee/i), sst: col(/^SST/i), addr: col(/to address/i), type: col(/granular status|^Type$/i),
        cod: col(/^(Converted COD Value|COD Amount)/i), name: col(/^(To Name|Customer Name|to_name)/i),
        created: col(/^(Order Creation Date|Create Time)/i), done: col(/^(Order Completion Date|Delivery Date)/i),
        batch: col(/^Batch ID/i), orderId: col(/^Order ID/i),
      };
      const file = f.split('/').pop().replace(/^[0-9a-f-]{16,37}-/, '');
      if (c.w < 0 || c.df < 0) { noWeight.push({ file, rows: A.length - hi - 1, columns: H.slice(0, 12).join(' | ') }); continue; }
      for (const x of A.slice(hi + 1)) {
        const tn = x[c.tn];
        if (!tn) continue;
        scanned++;
        const df = -(Number(x[c.df]) || 0), w = Number(x[c.w]) || 0, zone = String(x[c.zone] || '');
        const created = toDate(x[c.created]);
        if (created && created < FROM) continue;
        const key = [tn, x[c.type], df, x[c.cod]].join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        let fair = null;
        if (zone === 'WMSIA' && df > WM_FLAT) fair = WM_FLAT;
        else if (zone === 'EMSIA' && w > 2) fair = 23;
        if (fair === null) continue;
        rows.push({
          tn, file, created, done: toDate(x[c.done]), batch: x[c.batch] ?? '', orderId: x[c.orderId] ?? '',
          name: String(x[c.name] || ''), addr: String(x[c.addr] || ''), state: x[c.l1] || '', zone, w: r2(w),
          type: x[c.type] || '', cod: Number(x[c.cod]) || 0, df: r2(df), fair, over: r2((df - fair) * (1 + SST)),
        });
      }
    }
  }

  // Padankan dengan order E-Syifa: tracking API dahulu, kemudian nama penerima (order lama sebelum API)
  const tns = rows.map(r => r.tn);
  const ship = new Map();
  for (let i = 0; i < tns.length; i += 150) {
    const { data } = await db.from('ninjavan_shipments').select('tracking_number, submission:submissions(source, problem, created_at), fighter_order:fighter_orders(source, problem, created_at)')
      .in('tracking_number', tns.slice(i, i + 150));
    for (const s of data || []) ship.set(s.tracking_number, s.submission || s.fighter_order);
  }
  const names = [...new Set(rows.filter(r => !ship.has(r.tn)).map(r => r.name).filter(Boolean))];
  const byName = {};
  for (let i = 0; i < names.length; i += 100) {
    for (const t of ['submissions', 'fighter_orders']) {
      const { data } = await db.from(t).select('full_name, source, problem, created_at').in('full_name', names.slice(i, i + 100));
      for (const o of data || []) (byName[o.full_name.trim().toLowerCase()] ||= []).push(o);
    }
  }
  const pakejOf = o => (o?.problem || '').match(/Pakej:\s*([^|]+)/)?.[1]?.trim() || '';
  for (const r of rows) {
    let o = ship.get(r.tn), how = o ? 'Tracking API' : '';
    if (!o) {
      const cands = (byName[r.name.trim().toLowerCase()] || [])
        .filter(x => !r.created || Math.abs(new Date(x.created_at) - new Date(r.created)) < 20 * 864e5)
        .sort((a, b) => Math.abs(new Date(a.created_at) - new Date(r.created)) - Math.abs(new Date(b.created_at) - new Date(r.created)));
      o = cands[0];
      how = o ? 'Nama penerima' : '';
    }
    r.esyifa = o ? 'Ya' : 'Tidak dijumpai (mungkin MvFlip)';
    r.match = how;
    r.product = o?.source || '';
    r.pakej = pakejOf(o);
  }
  rows.sort((a, b) => b.over - a.over);

  const claim = rows.map((r, i) => ({
    'No': i + 1, 'Tracking ID': r.tn, 'Tarikh order': r.created, 'Tarikh selesai': r.done, 'Fail SOA': r.file, 'Batch ID': r.batch,
    'Penerima': r.name, 'Negeri': r.state, 'Zon bil': r.zone, 'Alamat': r.addr, 'Status': r.type, 'COD (RM)': r.cod,
    'Berat bil NV (kg)': r.w, 'Caj pos dicaj (RM)': r.df, 'Caj pos sepatutnya (RM)': r.fair, 'Lebihan + SST (RM)': r.over,
    'Order E-Syifa': r.esyifa, 'Padanan': r.match, 'Produk': r.product, 'Pakej': r.pakej,
  }));
  const sum = (a, f) => r2(a.reduce((n, x) => n + f(x), 0));
  const ours = rows.filter(r => r.esyifa === 'Ya'), other = rows.filter(r => r.esyifa !== 'Ya');
  const summary = [
    { Perkara: 'Tempoh', Nilai: `order sejak ${FROM}` },
    { Perkara: 'Fail SOA dibaca', Nilai: files.length - noWeight.length },
    { Perkara: 'Fail tanpa kolum berat / caj (tak boleh diaudit)', Nilai: noWeight.length },
    { Perkara: 'Baris SOA disemak', Nilai: scanned },
    { Perkara: 'Parcel terlebih caj (semua)', Nilai: rows.length },
    { Perkara: 'Jumlah lebihan + SST (semua)', Nilai: sum(rows, r => r.over) },
    { Perkara: 'Parcel E-Syifa', Nilai: ours.length },
    { Perkara: 'Lebihan E-Syifa (RM)', Nilai: sum(ours, r => r.over) },
    { Perkara: 'Parcel lain (mungkin MvFlip)', Nilai: other.length },
    { Perkara: 'Lebihan lain (RM)', Nilai: sum(other, r => r.over) },
    { Perkara: 'Asas', Nilai: 'Semenanjung: kadar rata RM4.50 sampai 3kg — produk kita maks ~1.2kg. EMSIA: > 2kg. Lebihan = (caj − sepatutnya) × 1.06 SST.' },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(claim), 'Tuntutan');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Ringkasan');
  if (noWeight.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(noWeight), 'Fail tanpa berat');
  XLSX.writeFile(wb, OUT);
  console.log(JSON.stringify({ out: OUT, files: files.length, noWeight: noWeight.length, scanned, claims: rows.length, total: sum(rows, r => r.over), esyifa: ours.length, esyifaTotal: sum(ours, r => r.over), other: other.length }, null, 1));
})().catch(e => { console.error(e); process.exit(1); });
