-- Migration 046: Remittance COD NinjaVan (auto dari Gmail / upload fail).
-- Setiap fail laporan COD NinjaVan = satu batch (ninjavan_remittances); setiap baris parcel = ninjavan_remittance_lines.
-- Baris yang padan tepat (tracking + Delivered + amaun sama) → parcel ditanda COD diterima (cod_remitted_at + cod_remittance_id).
-- Baris tak padan → 'Perlu semak' di Pos & COD.
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna jadual ini.

CREATE TABLE IF NOT EXISTS ninjavan_remittances (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source         TEXT NOT NULL CHECK (source IN ('email', 'upload')),
  message_id     TEXT,                         -- Gmail message id (email sahaja)
  email_subject  TEXT,
  email_from     TEXT,
  email_date     TIMESTAMPTZ,
  file_name      TEXT,
  file_hash      TEXT NOT NULL UNIQUE,         -- sha256 kandungan fail → fail sama tak diproses dua kali
  rows_total     INT NOT NULL DEFAULT 0,
  matched        INT NOT NULL DEFAULT 0,       -- ditanda diterima oleh batch ini
  already        INT NOT NULL DEFAULT 0,       -- dah ditanda sebelum ini
  review         INT NOT NULL DEFAULT 0,       -- perlu semak (amaun beza / belum Delivered)
  unknown        INT NOT NULL DEFAULT 0,       -- tracking tiada dalam sistem (cth parcel zaman CSV)
  amount_file    NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_matched NUMERIC(12,2) NOT NULL DEFAULT 0,
  fee_total      NUMERIC(12,2) NOT NULL DEFAULT 0,   -- caj COD (negatif dalam fail NinjaVan)
  net_total      NUMERIC(12,2) NOT NULL DEFAULT 0,   -- bersih COD sahaja (selepas caj COD, pos & SST) — kolum Full Net
  columns        JSONB,                        -- kolum yang dikesan (untuk debug format)
  created_by     UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at      TIMESTAMPTZ,
  undone_by      UUID
);
CREATE INDEX IF NOT EXISTS idx_nv_remit_created ON ninjavan_remittances(created_at DESC);

CREATE TABLE IF NOT EXISTS ninjavan_remittance_lines (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  remittance_id   UUID NOT NULL REFERENCES ninjavan_remittances(id) ON DELETE CASCADE,
  row_no          INT,
  tracking_number TEXT,
  name            TEXT,
  amount          NUMERIC(12,2),
  fee             NUMERIC(12,2),
  delivered_on    TEXT,
  shipment_id     UUID,
  result          TEXT NOT NULL CHECK (result IN ('matched', 'already', 'mismatch', 'not_delivered', 'unknown', 'confirmed', 'dismissed')),
  note            TEXT,
  resolved_at     TIMESTAMPTZ,
  resolved_by     UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_nv_remit_lines_batch ON ninjavan_remittance_lines(remittance_id);
CREATE INDEX IF NOT EXISTS idx_nv_remit_lines_open ON ninjavan_remittance_lines(result) WHERE result IN ('mismatch', 'not_delivered');
CREATE INDEX IF NOT EXISTS idx_nv_remit_lines_tracking ON ninjavan_remittance_lines(tracking_number);

ALTER TABLE ninjavan_shipments
  ADD COLUMN IF NOT EXISTS cod_remittance_id UUID REFERENCES ninjavan_remittances(id) ON DELETE SET NULL;

ALTER TABLE ninjavan_remittances ENABLE ROW LEVEL SECURITY;
ALTER TABLE ninjavan_remittance_lines ENABLE ROW LEVEL SECURITY;
