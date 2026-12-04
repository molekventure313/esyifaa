-- Migration 047: Auto-reply komen Facebook Page (mod cadang — HQ luluskan setiap jawapan).
-- Meta hantar komen baru ke /api/webhooks/meta → fb_comments (status 'new') → cron jana draf AI ('drafted')
-- → HQ lulus / edit / hide / langkau di dashboard → Graph API ('sent' / 'hidden' / 'skipped').
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna jadual ini.

-- Page yang token HQ boleh akses (butang "Sync page"). enabled = webhook dilanggan & komen dijawab.
CREATE TABLE IF NOT EXISTS fb_pages (
  page_id          TEXT PRIMARY KEY,
  name             TEXT,
  token_encrypted  TEXT,                          -- page access token (AES-256-GCM, env ADS_TOKEN_KEY)
  enabled          BOOLEAN NOT NULL DEFAULT FALSE,
  subscribed_at    TIMESTAMPTZ,                   -- bila app dilanggan ke medan feed page ini
  product          TEXT,                          -- produk utama page (kunci AD_PRODUCT_KEYS) — konteks untuk AI
  guide            TEXT,                          -- panduan jawapan khusus page (harga, link, nada)
  status_message   TEXT,                          -- ralat terakhir (cth: token tiada pages_manage_metadata)
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fb_comments (
  comment_id        TEXT PRIMARY KEY,             -- id komen Meta → webhook berulang tak cipta pendua
  page_id           TEXT NOT NULL REFERENCES fb_pages(page_id) ON DELETE CASCADE,
  post_id           TEXT,
  parent_id         TEXT,                         -- komen induk (jika ini balasan kepada komen lain)
  from_id           TEXT,
  from_name         TEXT,
  message           TEXT,
  post_message      TEXT,                         -- teks post / ad (diambil semasa jana draf)
  permalink         TEXT,
  commented_at      TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'new'
                    CHECK (status IN ('new', 'drafted', 'sent', 'hidden', 'skipped', 'failed')),
  draft_action      TEXT CHECK (draft_action IN ('reply', 'hide', 'skip')),
  draft_reply       TEXT,
  draft_reason      TEXT,                         -- sebab ringkas cadangan AI
  draft_attempts    INT NOT NULL DEFAULT 0,
  final_reply       TEXT,                         -- teks yang benar-benar dihantar
  reply_comment_id  TEXT,                         -- id komen balasan di Facebook
  error             TEXT,
  acted_by          UUID,
  acted_at          TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fb_comments_status ON fb_comments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fb_comments_page ON fb_comments(page_id, created_at DESC);

-- Hanya server (service role) baca/tulis
ALTER TABLE fb_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE fb_comments ENABLE ROW LEVEL SECURITY;
