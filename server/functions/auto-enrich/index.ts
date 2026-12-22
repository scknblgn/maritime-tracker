import { isTargetVessel } from "../../shared/turkishPorts.ts";
import { isStaleEta } from "../../shared/eta.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { findCachedCompany } from "../../lib/company-store.ts";
import { lookupMrvVessel, validImo } from "../../lib/mrv-import.ts";
import { searchBudget, settingsUsageStore } from "../../lib/search-budget.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BATCH_SIZE = 1;
const LOCAL_MATCH_LIMIT = 20;

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response(JSON.stringify({ error: "Missing Supabase env" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: candidates, error: selErr } = await supabase
    .from("vessels")
    .select(
      "mmsi, imo, name, flag, manager, doc_company, owner, company_website, company_phone, company_whatsapp, company_address, emails, ship_type, dimension_a, dimension_b, destination, eta, enrichment_status",
    )
    .or(`enriched_at.is.null,enriched_at.lt.${cutoff}`)
    .or(
      'imo.is.null,imo.eq.0,imo.eq.0000000,imo.eq."",owner.is.null,manager.is.null,emails.is.null',
    )
    .order("last_seen_at", { ascending: false })
    .not("destination", "is", null).limit(1000);

  if (selErr) {
    console.error("[auto-enrich] select error:", selErr);
    return new Response(JSON.stringify({ error: selErr.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const targetCandidates = (candidates || [])
    .filter((v) => isTargetVessel(v) && /^[1-9]\d{8}$/.test(v.mmsi))
    .sort((a, b) => (isStaleEta(a.eta) ? 1 : 0) - (isStaleEta(b.eta) ? 1 : 0));

  // 1) Ücretsiz yerel eşleştirme: MRV tablosu + kalıcı companies havuzu (0 API çağrısı)
  let localMatched = 0;
  const matchedMmsi = new Set<string>();
  for (const v of targetCandidates) {
    if (localMatched >= LOCAL_MATCH_LIMIT) break;
    const imoStr = String(v.imo ?? "").trim();
    const mrv = validImo(imoStr) ? await lookupMrvVessel(supabase, imoStr) : null;
    const docCompany = v.doc_company || mrv?.doc_company || null;

    const companiesToCheck = [v.manager, docCompany, v.owner].filter(
      (c): c is string => typeof c === "string" && c.trim().length > 2,
    );

    let cachedMatch: Awaited<ReturnType<typeof findCachedCompany>> = null;
    for (const cName of companiesToCheck) {
      const hit = await findCachedCompany(supabase, cName);
      if (hit && hit.emails.length > 0) {
        cachedMatch = hit;
        break;
      }
    }

    if (!mrv && !cachedMatch) continue;

    const patch: Record<string, unknown> = {};
    if (mrv && !v.doc_company) patch.doc_company = mrv.doc_company;
    if (mrv?.flag && !v.flag) patch.flag = mrv.flag;
    if (cachedMatch) {
      if (!v.company_website && cachedMatch.website) {
        patch.company_website = cachedMatch.website;
      }
      if (!v.company_phone && cachedMatch.phone) {
        patch.company_phone = cachedMatch.phone;
      }
      if (!v.company_whatsapp && cachedMatch.whatsapp) {
        patch.company_whatsapp = cachedMatch.whatsapp;
      }
      if (!v.company_address && cachedMatch.address) {
        patch.company_address = cachedMatch.address;
      }
      if (!Array.isArray(v.emails) || v.emails.length === 0) {
        patch.emails = cachedMatch.emails;
        patch.enrichment_status = "ok";
        patch.enrichment_error = null;
        patch.enriched_at = new Date().toISOString();
      }
    }

    if (Object.keys(patch).length > 0) {
      const { error: upErr } = await supabase
        .from("vessels")
        .update(patch)
        .eq("mmsi", v.mmsi);
      if (!upErr && patch.emails) {
        localMatched++;
        matchedMmsi.add(v.mmsi);
      }
    }
  }

  if (!Deno.env.get("GEMINI_API_KEY")) {
    return Response.json({
      localMatched,
      skipped: "Gemini API anahtarı eksik.",
    }, { headers: corsHeaders });
  }

  await searchBudget.load(settingsUsageStore(supabase));
  const budget = searchBudget.snapshot();
  if (budget.remaining <= 0) {
    return Response.json({
      localMatched,
      skipped: `Günlük Google arama sınırı doldu (${budget.used}/${budget.limit}).`,
    }, { headers: corsHeaders });
  }

  const valid = targetCandidates
    .filter((v) => !matchedMmsi.has(v.mmsi))
    .slice(0, BATCH_SIZE);

  console.log(
    `[auto-enrich] candidates: ${
      candidates?.length ?? 0
    }, localMatched: ${localMatched}, selected: ${valid.length}`,
  );

  const results: Array<
    { mmsi: string; imo: string; status: string; error?: string }
  > = [];

  for (const v of valid) {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/enrich-vessel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
        body: JSON.stringify({
          imo: v.imo ?? undefined,
          mmsi: String(v.mmsi).trim(),
          name: v.name || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      const status = json?.enrichment_status ||
        (res.ok ? "unknown" : "http_error");
      results.push({
        mmsi: String(v.mmsi),
        imo: String(v.imo),
        status,
        error: json?.enrichment_error ||
          (res.ok ? undefined : `HTTP ${res.status}`),
      });
      console.log(
        `[auto-enrich] ${v.mmsi} (IMO ${v.imo}) -> ${status}`,
        json?.enrichment_error ? `· ${json.enrichment_error}` : "",
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({
        mmsi: String(v.mmsi),
        imo: String(v.imo),
        status: "exception",
        error: msg,
      });
      console.error(`[auto-enrich] ${v.mmsi} exception:`, msg);
    }
    if (results.length < valid.length) {
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  return new Response(
    JSON.stringify({
      localMatched,
      processed: results.length,
      candidates: candidates?.length ?? 0,
      results,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
