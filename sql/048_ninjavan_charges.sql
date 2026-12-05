-- Migration 048: Caj sebenar NinjaVan setiap parcel (dari fail SOA COD).
-- SOA mengandungi SEMUA parcel yang dicaj (COD, bukan COD/FPX, Return) dengan COD Fee, Gross Delivery Fee, SST & Full Net.
-- Setiap baris SOA disimpan dalam ninjavan_remittance_lines (termasuk COD 0 → result 'charge'),
-- dan jumlah caj setiap parcel diringkaskan dalam ninjavan_shipments.nv_* (dikira semula setiap kali fail diproses / undo).
-- Fail SOA asal disimpan dalam bucket persendirian 'ninjavan-soa' supaya boleh diproses semula.
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna kolum ini.

-- ── Baris SOA: komponen caj (nilai seperti dalam fail: caj negatif) ──
ALTER TABLE ninjavan_remittance_lines
  ADD COLUMN IF NOT EXISTS soa_type      TEXT,            -- kolum "Type" mentah (Completed / Returned to Sender / …)
  ADD COLUMN IF NOT EXISTS batch_id      TEXT,            -- "Batch ID" NinjaVan
  ADD COLUMN IF NOT EXISTS batch_date    DATE,            -- "Batch Date" (tarikh NinjaVan remit / caj)
  ADD COLUMN IF NOT EXISTS delivery_fee  NUMERIC(12,2),   -- "Gross Delivery Fee" (negatif)
  ADD COLUMN IF NOT EXISTS sst           NUMERIC(12,2),   -- "SST" (negatif)
  ADD COLUMN IF NOT EXISTS net           NUMERIC(12,2);   -- "Full Net" (bersih kepada shipper; negatif = kita bayar)

-- 'charge' = baris tanpa kutipan COD (parcel FPX / Return) — rekod caj sahaja, tiada tindakan COD
ALTER TABLE ninjavan_remittance_lines DROP CONSTRAINT IF EXISTS ninjavan_remittance_lines_result_check;
ALTER TABLE ninjavan_remittance_lines ADD CONSTRAINT ninjavan_remittance_lines_result_check
  CHECK (result IN ('matched', 'already', 'mismatch', 'not_delivered', 'unknown', 'confirmed', 'dismissed', 'charge'));

-- ── Batch: jumlah caj + fail asal ──
ALTER TABLE ninjavan_remittances
  ADD COLUMN IF NOT EXISTS charge_total  NUMERIC(12,2) NOT NULL DEFAULT 0,  -- jumlah caj (positif): COD fee + pos + SST semua baris
  ADD COLUMN IF NOT EXISTS charges_at    TIMESTAMPTZ,                       -- bila caj dari fail ini direkod (null = batch lama, perlu hantar semula)
  ADD COLUMN IF NOT EXISTS storage_path  TEXT;                              -- fail asal dalam bucket ninjavan-soa

-- ── Parcel: ringkasan caj sebenar (positif = kos kepada kita) ──
ALTER TABLE ninjavan_shipments
  ADD COLUMN IF NOT EXISTS nv_cod_fee       NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS nv_delivery_fee  NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS nv_sst           NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS nv_charge_total  NUMERIC(12,2),  -- COD fee + pos + SST (termasuk caj return jika ada)
  ADD COLUMN IF NOT EXISTS nv_net           NUMERIC(12,2),  -- jumlah Full Net semua baris parcel ini
  ADD COLUMN IF NOT EXISTS nv_soa_type      TEXT,           -- jenis baris terakhir (Completed / Return …)
  ADD COLUMN IF NOT EXISTS nv_charged_at    DATE;           -- Batch Date terakhir

CREATE INDEX IF NOT EXISTS idx_nv_ship_charged ON ninjavan_shipments(nv_charged_at);

-- Fail SOA asal — PERSENDIRIAN (service role sahaja)
INSERT INTO storage.buckets (id, name, public)
VALUES ('ninjavan-soa', 'ninjavan-soa', false)
ON CONFLICT (id) DO NOTHING;
