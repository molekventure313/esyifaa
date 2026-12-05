-- Testimoni dari komen Facebook: AI tanda komen berbentuk testimoni semasa draf → HQ lulus / tolak di panel Komen Facebook
-- → yang diluluskan jadi rujukan angle iklan untuk ejen AI (alat MCP get_testimonials).
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna jadual ini.

CREATE TABLE IF NOT EXISTS fb_testimonials (
  id            BIGSERIAL PRIMARY KEY,
  comment_id    TEXT UNIQUE REFERENCES fb_comments(comment_id) ON DELETE SET NULL,
  page_id       TEXT,
  product       TEXT,                          -- kunci produk (sabun-garam, garam-pengasihan, kasturi-kijang) atau NULL
  from_name     TEXT,                          -- untuk semakan HQ sahaja; TIDAK dihantar ke ejen iklan
  message       TEXT NOT NULL,                 -- teks asal komen
  summary       TEXT,                          -- ringkasan AI: masalah → perubahan
  permalink     TEXT,
  commented_at  TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by   UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fb_testimonials_status ON fb_testimonials(status, product);

ALTER TABLE fb_testimonials ENABLE ROW LEVEL SECURITY;   -- server sahaja (service role)
