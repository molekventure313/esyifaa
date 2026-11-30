# Auto Remittance COD NinjaVan dari Gmail

NinjaVan tiada API remittance. Setiap hari **Finance - COD Payment (MY)** (`@ninjavan.co`) hantar email
**"COD SOA YYYYMMDD (Daily Offset +) MOLEK VENTURE"** dengan lampiran Excel (satu baris = satu parcel,
kolum `Tracking ID`, `COD Amount`, `COD Fee`, `Amount owing to/(from) shipper (Full Net)`, `To Name`, …).

Aliran:

```
Gmail ──(Apps Script, setiap jam)──► POST /api/webhooks/ninjavan-remittance (x-inbox-secret)
      └─ label "E-Syifa/COD Diproses"          │
                                               ▼
                         baca Excel → padan Tracking ID dengan ninjavan_shipments
                           • Delivered + amaun sama  → COD Diterima (auto, + kredit lejar fighter)
                           • amaun beza / belum Delivered → "Perlu semak" di Pos & COD
                           • tracking tiada (parcel zaman CSV) → dikira sahaja
```

Sandaran: butang **📤 Upload fail COD** di Pos & COD (fail sama tak akan diproses dua kali).
Setiap batch boleh di-**Undo** dari "Sejarah".

## Setup (sekali)

1. **Migration** — jalankan `sql/046_ninjavan_remittances.sql` dalam Supabase SQL Editor.
2. **Netlify env** — tambah `NINJAVAN_REMIT_INBOX_SECRET` (nilai rawak panjang; salin dari `.env.local`).
   Tambah juga nama ini ke `SECRETS_SCAN_OMIT_KEYS` jika secrets scan Netlify gagal.
3. **Apps Script** (akaun Gmail yang terima email NinjaVan):
   1. Buka <https://script.google.com> → **New project** → namakan "E-Syifa COD NinjaVan".
   2. Padam kod asal, paste isi `docs/ninjavan-cod-gmail-apps-script.gs` → **Save**.
   3. ⚙️ **Project Settings** → **Script Properties** → *Add script property*:
      - `INBOX_URL` = `https://<domain E-Syifa>/api/webhooks/ninjavan-remittance`
      - `INBOX_SECRET` = nilai sama dengan `NINJAVAN_REMIT_INBOX_SECRET`
   4. Pilih fungsi **pasangTrigger** → **Run** → *Review permissions* → pilih akaun → *Advanced* →
      *Go to project (unsafe)* → **Allow**. (Amaran "unverified" normal — script milik anda sendiri.)
   5. Pilih fungsi **prosesEmailCod** → **Run** → semak *Execution log*: setiap email patut `→ 200`.
4. Buka **Pos & COD** → panel "🏦 Remittance COD" → batch baru muncul dalam **Sejarah**.

## Nota

- Carian Gmail: `from:ninjavan.co subject:"COD SOA" has:attachment newer_than:30d` (ubah `QUERY` jika subjek bertukar).
- Email yang gagal (bukan 200) tak dilabel → dicuba semula jam berikutnya.
- Hanya parcel yang dihantar melalui API NinjaVan (ada dalam `ninjavan_shipments`) boleh dipadankan.
