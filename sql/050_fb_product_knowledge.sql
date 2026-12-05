-- Komen Facebook: pengetahuan setiap PRODUK (bukan setiap page) + produk & link iklan bagi setiap komen.
-- Draf AI guna pengetahuan produk iklan yang dikomen; penutup "Klik link untuk order sekarang" + link lalai produk
-- ditampal oleh sistem. Kolum fb_pages.product tidak lagi digunakan (dibiarkan, tiada kesan).
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna jadual / kolum ini.

-- Nilai yang diubah HQ sahaja disimpan di sini; selagi kosong, kod guna lalai dalam src/lib/fb-comments/knowledge.js
CREATE TABLE IF NOT EXISTS fb_product_knowledge (
  product     TEXT PRIMARY KEY,            -- kunci produk (sabun-garam, garam-pengasihan, kasturi-kijang)
  knowledge   TEXT,                        -- NULL = guna lalai
  link        TEXT,                        -- link order lalai (HQ); NULL = guna lalai
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE fb_product_knowledge ENABLE ROW LEVEL SECURITY;   -- server sahaja (service role)

ALTER TABLE fb_comments
  ADD COLUMN IF NOT EXISTS product   TEXT,   -- produk iklan yang dikomen (dari link iklan, atau tekaan AI)
  ADD COLUMN IF NOT EXISTS post_link TEXT;   -- link butang iklan / post; '' = sudah disemak, tiada link
