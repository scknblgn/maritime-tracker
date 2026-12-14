// Mevcut veritabanı ilk kez oluşturulduktan sonra eklenen yeni tabloları
// (companies, mrv_vessels) sunucu açılışında geriye uyumlu olarak oluşturur.
// Mevcut verilere dokunmaz; tüm ifadeler idempotent'tir.

import postgres from "npm:postgres@3.4.5";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS public.companies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    normalized_name text NOT NULL UNIQUE,
    display_name text NOT NULL,
    country text,
    website text,
    domain text,
    emails jsonb NOT NULL DEFAULT '[]'::jsonb,
    source text,
    last_crawled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS companies_domain_idx ON public.companies (domain) WHERE domain IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS public.mrv_vessels (
    imo text PRIMARY KEY,
    name text,
    ship_type text,
    flag text,
    doc_company text NOT NULL,
    reporting_period integer,
    imported_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS mrv_vessels_doc_company_idx ON public.mrv_vessels (doc_company)`,
  `GRANT SELECT ON public.companies, public.mrv_vessels TO web_anon`,
  `GRANT ALL ON public.companies, public.mrv_vessels TO service_role`,
  `ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS phone text`,
  `ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS whatsapp text`,
  `ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS address text`,
  `ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS vessels jsonb NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE public.vessels ADD COLUMN IF NOT EXISTS company_phone text`,
  `ALTER TABLE public.vessels ADD COLUMN IF NOT EXISTS company_whatsapp text`,
  `ALTER TABLE public.vessels ADD COLUMN IF NOT EXISTS company_address text`,
  `CREATE TABLE IF NOT EXISTS public.vessel_visits (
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
  )`,
  `CREATE INDEX IF NOT EXISTS vessel_visits_mmsi_last_idx ON public.vessel_visits (mmsi, last_seen_at DESC)`,
  `CREATE INDEX IF NOT EXISTS vessel_visits_imo_first_idx ON public.vessel_visits (imo, first_seen_at DESC) WHERE imo IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS vessel_visits_first_seen_idx ON public.vessel_visits (first_seen_at DESC)`,
  `GRANT SELECT ON public.vessel_visits TO web_anon`,
  `GRANT ALL ON public.vessel_visits TO service_role`,
  `NOTIFY pgrst, 'reload schema'`,
];

async function resolveDatabaseUrl(): Promise<string | null> {
  const explicit = Deno.env.get("DATABASE_URL")?.trim();
  if (explicit) return explicit;

  try {
    const pw = (await Deno.readTextFile("/secrets/postgres_password")).trim();
    if (!pw) return null;
    const host = Deno.env.get("PGHOST")?.trim() || "db";
    const port = Deno.env.get("PGPORT")?.trim() || "5432";
    const user = Deno.env.get("PGUSER")?.trim() || "postgres";
    const database = Deno.env.get("PGDATABASE")?.trim() || "maritime";
    return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pw)}@${host}:${port}/${encodeURIComponent(database)}`;
  } catch {
    return null;
  }
}

export async function ensureSchema(): Promise<{ skipped?: boolean; ok?: boolean }> {
  const dbUrl = await resolveDatabaseUrl();
  if (!dbUrl) {
    console.log("[schema] DATABASE_URL veya /secrets/postgres_password bulunamadı, açılış migration'ı atlandı.");
    return { skipped: true };
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 15; attempt++) {
    const sql = postgres(dbUrl, { max: 1, connect_timeout: 5, idle_timeout: 5 });
    try {
      for (const stmt of SCHEMA_STATEMENTS) {
        await sql.unsafe(stmt);
      }
      await sql.end({ timeout: 2 });
      console.log("[schema] companies ve mrv_vessels tabloları hazır.");
      return { ok: true };
    } catch (err) {
      lastErr = err;
      try {
        await sql.end({ timeout: 1 });
      } catch {
        // yoksay
      }
      if (attempt < 15) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
