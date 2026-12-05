-- Komen Facebook: page dikaitkan dengan akaun Ads Hub (HQ / ejen AI) yang menggunakannya.
-- Sync page kini tarik dari token HQ + setiap ejen AI; panel komen gabung semua page dengan label akaun.
-- Run in Supabase SQL Editor — SEBELUM deploy kod yang guna kolum ini.

ALTER TABLE fb_pages
  ADD COLUMN IF NOT EXISTS marketer_id UUID REFERENCES profiles(id) ON DELETE SET NULL;   -- NULL = belum ditetapkan

CREATE INDEX IF NOT EXISTS idx_fb_pages_marketer ON fb_pages(marketer_id);

-- Page yang sudah dipilih sebagai Facebook Page autopilot sesuatu akaun → terus dikaitkan dengan akaun itu
UPDATE fb_pages p SET marketer_id = c.marketer_id
FROM meta_connections c
JOIN profiles pr ON pr.id = c.marketer_id AND (pr.role = 'super_admin' OR pr.is_ai_agent)
WHERE p.marketer_id IS NULL AND c.autopilot_page_id = p.page_id;
