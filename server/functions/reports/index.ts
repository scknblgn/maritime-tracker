import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { loadAndBuildReport } from "../../lib/reports.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return Response.json({ error: "GET veya POST gerekli." }, { status: 405, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return Response.json({ error: "Sunucu yapılandırması eksik." }, { status: 500, headers: corsHeaders });
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  try {
    const report = await loadAndBuildReport(db);
    return Response.json(report, { headers: corsHeaders });
  } catch (e) {
    console.error("[reports] hata:", e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500, headers: corsHeaders },
    );
  }
}
