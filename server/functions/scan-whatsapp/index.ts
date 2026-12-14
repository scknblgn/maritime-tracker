// Mevcut şirket web sitelerinden ücretsiz olarak WhatsApp hatlarını tarar (0 Gemini API maliyeti).

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { crawlCompanyWebsiteDetails } from "../../lib/website-crawler.ts";
import { saveSetting } from "../../lib/settings.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

interface RecentWhatsappHit {
  id: string;
  name: string;
  website: string;
  whatsapp: string | null;
}

interface WhatsappScanState {
  running: boolean;
  stopRequested: boolean;
  total: number;
  processed: number;
  found: number;
  currentCompany: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recent: RecentWhatsappHit[];
}

const state: WhatsappScanState = {
  running: false,
  stopRequested: false,
  total: 0,
  processed: 0,
  found: 0,
  currentCompany: null,
  startedAt: null,
  finishedAt: null,
  lastError: null,
  recent: [],
};

interface ScanCandidateCompany {
  id: string;
  display_name: string;
  website: string;
  whatsapp: string | null;
  vessels: unknown;
}

async function fetchScanCandidates(db: SupabaseClient, limit: number): Promise<ScanCandidateCompany[]> {
  const candidates: ScanCandidateCompany[] = [];
  let cursor = "";
  for (let page = 0; page < 10 && candidates.length < limit; page++) {
    let query = db
      .from("companies")
      .select("id, display_name, website, whatsapp, vessels")
      .not("website", "is", null)
      .is("whatsapp", null)
      .order("id", { ascending: true })
      .limit(1000);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query;
    if (error) throw new Error(error.message || JSON.stringify(error));
    const rows = (data ?? []) as ScanCandidateCompany[];
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) {
      if (r.website && r.website.trim() && !r.whatsapp) {
        candidates.push(r);
        if (candidates.length >= limit) break;
      }
    }
    if (rows.length < 1000) break;
  }
  return candidates;
}

async function processScanList(
  db: SupabaseClient,
  candidates: ScanCandidateCompany[],
  markInitialDone = false,
): Promise<{ processed: number; found: number }> {
  try {
    for (const company of candidates) {
      if (state.stopRequested) {
        state.lastError = "Kullanıcı tarafından durduruldu.";
        break;
      }
      state.currentCompany = company.display_name;
      try {
        const { whatsapp } = await crawlCompanyWebsiteDetails(
          company.website,
          company.display_name,
          { maxPages: 4, budgetMs: 9_000 },
        );
        state.processed++;
        if (whatsapp) {
          const { error: upErr } = await db
            .from("companies")
            .update({ whatsapp, updated_at: new Date().toISOString() })
            .eq("id", company.id);
          if (!upErr) {
            state.found++;
            // Bağlı aktif gemi satırlarına da işle
            const mmsiList = Array.isArray(company.vessels)
              ? company.vessels
                .map((v) => (v && typeof v === "object" && "mmsi" in v ? String((v as { mmsi?: unknown }).mmsi ?? "") : ""))
                .filter((m) => /^[1-9]\d{8}$/.test(m))
              : [];
            if (mmsiList.length > 0) {
              await db
                .from("vessels")
                .update({ company_whatsapp: whatsapp })
                .in("mmsi", mmsiList)
                .is("company_whatsapp", null);
            }
          }
          state.recent = [
            { id: company.id, name: company.display_name, website: company.website, whatsapp },
            ...state.recent,
          ].slice(0, 30);
        }
      } catch (e) {
        state.processed++;
        console.warn(`[scan-whatsapp] ${company.display_name}:`, e instanceof Error ? e.message : e);
      }

      if (!state.stopRequested) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    if (markInitialDone && !state.stopRequested) {
      await saveSetting(db, "WHATSAPP_INITIAL_SCAN_DONE", "true").catch(() => {});
    }
    return { processed: state.processed, found: state.found };
  } finally {
    state.running = false;
    state.currentCompany = null;
    state.finishedAt = new Date().toISOString();
  }
}

export async function runWhatsappWebsiteScan(
  db: SupabaseClient,
  limit = 150,
  options?: { markInitialDone?: boolean },
): Promise<{ total: number; processed: number; found: number }> {
  if (state.running) {
    return { total: state.total, processed: state.processed, found: state.found };
  }
  const candidates = await fetchScanCandidates(db, Math.max(1, Math.min(300, limit)));
  state.running = candidates.length > 0;
  state.stopRequested = false;
  state.total = candidates.length;
  state.processed = 0;
  state.found = 0;
  state.currentCompany = null;
  state.startedAt = new Date().toISOString();
  state.finishedAt = candidates.length === 0 ? new Date().toISOString() : null;
  state.lastError = null;
  state.recent = [];

  if (candidates.length === 0) {
    if (options?.markInitialDone) {
      await saveSetting(db, "WHATSAPP_INITIAL_SCAN_DONE", "true").catch(() => {});
    }
    return { total: 0, processed: 0, found: 0 };
  }

  const res = await processScanList(db, candidates, options?.markInitialDone);
  return { total: candidates.length, ...res };
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return Response.json({ error: "Sunucu yapılandırması eksik." }, { status: 500, headers: corsHeaders });
  }

  if (req.method === "GET") {
    return Response.json(state, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return Response.json({ error: "GET veya POST gerekli." }, { status: 405, headers: corsHeaders });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? "status");
  if (action === "status") {
    return Response.json(state, { headers: corsHeaders });
  }
  if (action === "stop") {
    if (state.running) state.stopRequested = true;
    return Response.json(state, { headers: corsHeaders });
  }
  if (action !== "start") {
    return Response.json({ error: "Geçersiz action." }, { status: 400, headers: corsHeaders });
  }

  if (state.running) {
    return Response.json({ alreadyRunning: true, ...state }, { headers: corsHeaders });
  }

  const requestedLimit = Number(body?.limit ?? 150);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(300, Math.floor(requestedLimit)))
    : 150;

  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const candidates = await fetchScanCandidates(db, limit);

  state.running = candidates.length > 0;
  state.stopRequested = false;
  state.total = candidates.length;
  state.processed = 0;
  state.found = 0;
  state.currentCompany = null;
  state.startedAt = new Date().toISOString();
  state.finishedAt = candidates.length === 0 ? new Date().toISOString() : null;
  state.lastError = null;
  state.recent = [];

  if (candidates.length > 0) {
    void processScanList(db, candidates, false);
  }

  return Response.json({ started: candidates.length > 0, ...state }, { headers: corsHeaders });
}
