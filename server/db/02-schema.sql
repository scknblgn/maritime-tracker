-- Maritime Tracker veritabanı şeması (Supabase'deki yapının aynısı)

CREATE TABLE IF NOT EXISTS public.vessels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mmsi text NOT NULL UNIQUE,
  imo text,
  name text,
  call_sign text,
  ship_type integer DEFAULT 0,
  ship_type_name text DEFAULT 'Bilinmiyor',
  flag text,
  destination text,
  eta text,
  dimension_a integer,
  dimension_b integer,
  dimension_c integer,
  dimension_d integer,
  first_seen_at timestamptz DEFAULT now(),
  last_seen_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now(),
  owner text,
  manager text,
  doc_company text,
  owner_country text,
  company_website text,
  company_phone text,
  company_whatsapp text,
  company_address text,
  emails jsonb,
  enrichment_status text,
  enrichment_error text,
  enriched_at timestamptz
);
CREATE INDEX IF NOT EXISTS vessels_imo_idx ON public.vessels (imo) WHERE imo IS NOT NULL;
CREATE INDEX IF NOT EXISTS vessels_last_seen_idx ON public.vessels (last_seen_at DESC);
CREATE INDEX IF NOT EXISTS vessels_enriched_at_idx ON public.vessels (enriched_at);

CREATE TABLE IF NOT EXISTS public.email_outreach_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mmsi text NOT NULL,
  imo text,
  vessel_name text,
  recipient_email text NOT NULL,
  recipient_company text,
  status text NOT NULL DEFAULT 'sent',
  resend_message_id text,
  error_message text,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_outreach_log_recipient_idx ON public.email_outreach_log (lower(recipient_email));
CREATE UNIQUE INDEX IF NOT EXISTS email_outreach_log_mmsi_email_unique
  ON public.email_outreach_log (mmsi, lower(recipient_email)) WHERE status = 'sent';
CREATE INDEX IF NOT EXISTS email_outreach_log_sent_at_idx ON public.email_outreach_log (sent_at);

CREATE TABLE IF NOT EXISTS public.email_suppression (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  domain text,
  reason text NOT NULL DEFAULT 'manual',
  source text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR domain IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS email_suppression_email_key ON public.email_suppression (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS email_suppression_domain_key ON public.email_suppression (lower(domain)) WHERE domain IS NOT NULL;

-- Yetkiler: arayüz sadece okur, sunucu fonksiyonları her şeyi yapar.
GRANT USAGE ON SCHEMA public TO web_anon, service_role;
GRANT SELECT ON public.vessels, public.email_outreach_log TO web_anon;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;

-- Uygulama ayarları ve gizli anahtarlar (API anahtarları, giriş parolasının özeti).
-- Sadece sunucu fonksiyonları erişebilir; arayüz (web_anon) bu tabloyu göremez.
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.app_settings FROM web_anon;
GRANT ALL ON public.app_settings TO service_role;

-- Kalıcı firma havuzu: bilinen şirketlerin web siteleri ve e-postaları
CREATE TABLE IF NOT EXISTS public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_name text NOT NULL UNIQUE,
  display_name text NOT NULL,
  country text,
  website text,
  domain text,
  phone text,
  whatsapp text,
  address text,
  emails jsonb NOT NULL DEFAULT '[]'::jsonb,
  vessels jsonb NOT NULL DEFAULT '[]'::jsonb,
  source text,
  last_crawled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS companies_domain_idx ON public.companies (domain) WHERE domain IS NOT NULL;

-- AB resmi açık verisi (EMSA THETIS-MRV): IMO -> DOC şirketi referans tablosu
CREATE TABLE IF NOT EXISTS public.mrv_vessels (
  imo text PRIMARY KEY,
  name text,
  ship_type text,
  flag text,
  doc_company text NOT NULL,
  reporting_period integer,
  imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mrv_vessels_doc_company_idx ON public.mrv_vessels (doc_company);

GRANT SELECT ON public.companies, public.mrv_vessels TO web_anon;
GRANT ALL ON public.companies, public.mrv_vessels TO service_role;

-- Kalıcı Türkiye sefer geçmişi (gemiler 7 gün sonra vessels tablosundan silinse bile korunur)
CREATE TABLE IF NOT EXISTS public.vessel_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mmsi text NOT NULL,
  imo text,
  vessel_name text,
  ship_type integer,
  flag text,
  port text NOT NULL,
  raw_destination text,
  source text NOT NULL DEFAULT 'ais',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vessel_visits_mmsi_last_idx ON public.vessel_visits (mmsi, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS vessel_visits_imo_first_idx ON public.vessel_visits (imo, first_seen_at DESC) WHERE imo IS NOT NULL;
CREATE INDEX IF NOT EXISTS vessel_visits_first_seen_idx ON public.vessel_visits (first_seen_at DESC);
GRANT SELECT ON public.vessel_visits TO web_anon;
GRANT ALL ON public.vessel_visits TO service_role;
