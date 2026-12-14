// Eski istemcilerin zenginleştirme isteklerini Gemini işleyicisine yönlendirir.
import enrichVessel from "../enrich-vessel/index.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function readOptionalJson(req: Request) {
  const raw = await req.text();
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON body");
  }
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let body: any = null;
  try {
    body = await readOptionalJson(req);
  } catch (e) {
    return jsonResponse(
      { error: e instanceof Error ? e.message : String(e) },
      400,
    );
  }

  const AIS_KEY = Deno.env.get("AISSTREAM_API_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!SUPABASE_URL || !SERVICE_KEY) {
    return jsonResponse({ error: "Missing Supabase env" }, 500);
  }

  if (body?.action === "enrich-vessel" || body?.imo) {
    return enrichVessel(
      new Request(req.url, { method: "POST", body: JSON.stringify(body) }),
    );
  }

  // VPS sürümü: AIS verisi ais-collector.ts tarafından 7/24 toplanıyor.
  // Bu uç nokta artık sadece zenginleştirme yedeği olarak kullanılıyor.
  return jsonResponse({ ok: true, collector: "continuous", hasKey: !!AIS_KEY });
});
