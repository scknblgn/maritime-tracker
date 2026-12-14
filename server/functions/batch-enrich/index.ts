import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { isTargetVessel } from "../../shared/turkishPorts.ts";
import { isStaleEta } from "../../shared/eta.ts";
import { findCachedCompany, upsertCompany } from "../../lib/company-store.ts";
import { lookupMrvVessel, validImo } from "../../lib/mrv-import.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

interface RecentItem {
  mmsi: string;
  imo: string | null;
  name: string | null;
  status: string;
  company: string | null;
  emailCount: number;
  error?: string | null;
}

interface BatchState {
  running: boolean;
  stopRequested: boolean;
  total: number;
  processed: number;
  foundEmails: number;
  localMatched: number;
  partial: number;
  failed: number;
  currentVessel: { mmsi: string; imo: string | null; name: string | null } | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recent: RecentItem[];
}

const state: BatchState = {
  running: false,
  stopRequested: false,
  total: 0,
  processed: 0,
  foundEmails: 0,
  localMatched: 0,
  partial: 0,
  failed: 0,
  currentVessel: null,
  startedAt: null,
  finishedAt: null,
  lastError: null,
  recent: [],
};

function pushRecent(item: RecentItem) {
  state.recent = [item, ...state.recent].slice(0, 50);
}

interface CandidateVessel {
  mmsi: string;
  imo: string | null;
  name: string | null;
  flag: string | null;
  manager: string | null;
  doc_company: string | null;
  owner: string | null;
  company_website: string | null;
  company_phone: string | null;
  company_whatsapp: string | null;
  company_address: string | null;
  emails: unknown;
  ship_type: number | null;
  dimension_a: number | null;
  dimension_b: number | null;
  destination: string | null;
  eta: string | null;
  last_seen_at: string | null;
}

async function runBatch(
  db: SupabaseClient,
  supabaseUrl: string,
  serviceKey: string,
  candidates: CandidateVessel[],
) {
  try {
    for (const v of candidates) {
      if (state.stopRequested) {
        state.lastError = "Kullanıcı tarafından durduruldu.";
        break;
      }

      const imoStr = String(v.imo ?? "").trim();
      const hasImo = validImo(imoStr);
      state.currentVessel = {
        mmsi: v.mmsi,
        imo: hasImo ? imoStr : (imoStr || null),
        name: v.name ?? null,
      };

      // 1) Ücretsiz yerel eşleştirme (MRV + kalıcı companies havuzu)
      let matchedLocally = false;
      try {
        const mrv = hasImo ? await lookupMrvVessel(db, imoStr) : null;
        const docCompany = v.doc_company || mrv?.doc_company || null;
        const companiesToCheck = [v.manager, docCompany, v.owner].filter(
          (c): c is string => typeof c === "string" && c.trim().length > 2,
        );

        let cachedHit: Awaited<ReturnType<typeof findCachedCompany>> = null;
        let matchedName: string | null = null;
        for (const cName of companiesToCheck) {
          const hit = await findCachedCompany(db, cName);
          if (hit && hit.emails.length > 0) {
            cachedHit = hit;
            matchedName = cName;
            break;
          }
        }

        if (cachedHit && matchedName) {
          const patch: Record<string, unknown> = {
            emails: cachedHit.emails,
            enrichment_status: "ok",
            enrichment_error: null,
            enriched_at: new Date().toISOString(),
          };
          if (mrv && !v.doc_company) patch.doc_company = mrv.doc_company;
          if (mrv?.flag && !v.flag) patch.flag = mrv.flag;
          if (!v.company_website && cachedHit.website) patch.company_website = cachedHit.website;
          if (!v.company_phone && cachedHit.phone) patch.company_phone = cachedHit.phone;
          if (!v.company_whatsapp && cachedHit.whatsapp) patch.company_whatsapp = cachedHit.whatsapp;
          if (!v.company_address && cachedHit.address) patch.company_address = cachedHit.address;

          const { error: upErr } = await db.from("vessels").update(patch).eq("mmsi", v.mmsi);
          if (!upErr) {
            await upsertCompany(db, {
              name: matchedName,
              vessel: {
                mmsi: v.mmsi,
                imo: hasImo ? imoStr : null,
                name: v.name ?? null,
                flag: String(patch.flag ?? v.flag ?? "") || null,
                last_seen_at: v.last_seen_at ?? new Date().toISOString(),
              },
            });
            matchedLocally = true;
            state.localMatched++;
            state.foundEmails++;
            state.processed++;
            pushRecent({
              mmsi: v.mmsi,
              imo: hasImo ? imoStr : null,
              name: v.name ?? null,
              status: "ok",
              company: cachedHit.display_name,
              emailCount: cachedHit.emails.length,
            });
          }
        }
      } catch (e) {
        console.warn("[batch-enrich] local match warn:", e);
      }

      if (matchedLocally) continue;

      if (!Deno.env.get("GEMINI_API_KEY")) {
        state.lastError = "Ayarlar sayfasında Gemini API anahtarı tanımlı değil.";
        break;
      }

      // 2) Harici enrich-vessel çağrısı
      try {
        const res = await fetch(`${supabaseUrl}/functions/v1/enrich-vessel`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceKey}`,
          },
          body: JSON.stringify({
            imo: hasImo ? imoStr : undefined,
            mmsi: v.mmsi,
            name: v.name ?? undefined,
          }),
          signal: AbortSignal.timeout(95_000),
        });
        const json = await res.json().catch(() => ({}));
        state.processed++;

        if ([401, 403, 429].includes(res.status)) {
          state.failed++;
          state.lastError = json?.error || `Gemini API sınır/yetki hatası (HTTP ${res.status}).`;
          pushRecent({
            mmsi: v.mmsi,
            imo: hasImo ? imoStr : null,
            name: v.name ?? null,
            status: "error",
            company: null,
            emailCount: 0,
            error: state.lastError,
          });
          break;
        }

        const status = String(json?.enrichment_status || (res.ok ? "partial" : "error"));
        const emailsArr = Array.isArray(json?.emails) ? json.emails : [];
        const companyName = String(
          json?.manager ?? json?.doc_company ?? json?.owner ?? v.manager ?? v.doc_company ?? v.owner ?? "",
        ) || null;

        if (emailsArr.length > 0) {
          state.foundEmails++;
        } else if (status === "error") {
          state.failed++;
        } else {
          state.partial++;
        }

        pushRecent({
          mmsi: v.mmsi,
          imo: String(json?.imo ?? (hasImo ? imoStr : "")) || null,
          name: v.name ?? null,
          status: emailsArr.length > 0 ? "ok" : status,
          company: companyName,
          emailCount: emailsArr.length,
          error: json?.enrichment_error ?? json?.error ?? null,
        });
      } catch (e) {
        state.processed++;
        state.failed++;
        const msg = e instanceof Error ? e.message : String(e);
        pushRecent({
          mmsi: v.mmsi,
          imo: hasImo ? imoStr : null,
          name: v.name ?? null,
          status: "error",
          company: null,
          emailCount: 0,
          error: msg,
        });
      }

      if (!state.stopRequested) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
  } finally {
    state.running = false;
    state.currentVessel = null;
    state.finishedAt = new Date().toISOString();
  }
}

export default async function handler(req: Request) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return Response.json(
      { error: "Sunucu yapılandırması eksik." },
      { status: 500, headers: corsHeaders },
    );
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
    if (state.running) {
      state.stopRequested = true;
    }
    return Response.json(state, { headers: corsHeaders });
  }

  if (action !== "start") {
    return Response.json({ error: "Geçersiz action." }, { status: 400, headers: corsHeaders });
  }

  if (state.running) {
    return Response.json({ alreadyRunning: true, ...state }, { headers: corsHeaders });
  }

  const requestedLimit = Number(body?.limit ?? 50);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, Math.floor(requestedLimit)))
    : 50;

  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: rows, error } = await db
    .from("vessels")
    .select(
      "mmsi, imo, name, flag, manager, doc_company, owner, company_website, company_phone, company_whatsapp, company_address, emails, ship_type, dimension_a, dimension_b, destination, eta, last_seen_at",
    )
    .order("last_seen_at", { ascending: false })
    .limit(2000);

  if (error) {
    return Response.json({ error: error.message }, { status: 500, headers: corsHeaders });
  }

  const eligible = (rows ?? [])
    .filter((v) =>
      isTargetVessel(v) &&
      /^[1-9]\d{8}$/.test(String(v.mmsi ?? "")) &&
      (!Array.isArray(v.emails) || v.emails.length === 0)
    )
    .sort((a, b) => {
      const staleDiff = (isStaleEta(a.eta) ? 1 : 0) - (isStaleEta(b.eta) ? 1 : 0);
      if (staleDiff !== 0) return staleDiff;
      const aImo = validImo(String(a.imo ?? "")) ? 1 : 0;
      const bImo = validImo(String(b.imo ?? "")) ? 1 : 0;
      if (aImo !== bImo) return bImo - aImo;
      return String(b.last_seen_at ?? "").localeCompare(String(a.last_seen_at ?? ""));
    })
    .slice(0, limit) as CandidateVessel[];

  state.running = eligible.length > 0;
  state.stopRequested = false;
  state.total = eligible.length;
  state.processed = 0;
  state.foundEmails = 0;
  state.localMatched = 0;
  state.partial = 0;
  state.failed = 0;
  state.currentVessel = null;
  state.startedAt = new Date().toISOString();
  state.finishedAt = eligible.length === 0 ? new Date().toISOString() : null;
  state.lastError = null;
  state.recent = [];

  if (eligible.length > 0) {
    void runBatch(db, SUPABASE_URL, SERVICE_KEY, eligible);
  }

  return Response.json({ started: eligible.length > 0, ...state }, { headers: corsHeaders });
}
