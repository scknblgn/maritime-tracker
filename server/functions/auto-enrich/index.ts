import { isTargetVessel } from "../../shared/turkishPorts.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BATCH_SIZE = 1;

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

  if (!Deno.env.get("GEMINI_API_KEY")) {
    return Response.json({ skipped: "Gemini API anahtarı eksik." }, {
      headers: corsHeaders,
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: candidates, error: selErr } = await supabase
    .from("vessels")
    .select(
      "mmsi, imo, name, ship_type, dimension_a, dimension_b, destination, enrichment_status",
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

  const valid = (candidates || []).filter(
    (v) => isTargetVessel(v) && /^[1-9]\d{8}$/.test(v.mmsi),
  ).slice(0, BATCH_SIZE);

  console.log(
    `[auto-enrich] candidates: ${
      candidates?.length ?? 0
    }, selected: ${valid.length}`,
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
  }

  return new Response(
    JSON.stringify({
      processed: results.length,
      candidates: candidates?.length ?? 0,
      results,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
