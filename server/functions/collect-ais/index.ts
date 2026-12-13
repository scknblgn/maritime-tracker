// Edge function: AIS collection + vessel enrichment fallback endpoint.
import { createClient } from "npm:@supabase/supabase-js@2";
import { withEquasisAccount, isQuotaHtml } from "../_shared/equasis-accounts.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface EnrichResult {
  imo: string;
  owner?: string;
  manager?: string;
  doc_company?: string;
  owner_country?: string;
  enrichment_status: "ok" | "partial" | "error";
  enrichment_error?: string;
}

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

async function equasisLogin(email: string, password: string): Promise<string | null> {
  const body = new URLSearchParams({
    j_email: email,
    j_password: password,
    submit: "Login",
  });
  const res = await fetch("https://www.equasis.org/EquasisWeb/authen/HomePage?fs=HomePage", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    },
    body: body.toString(),
    redirect: "manual",
  });
  const html = await res.text();
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(/JSESSIONID=([^;]+)/);
  if (!match) {
    console.error("[Equasis] login failed, no JSESSIONID");
    return null;
  }
  if (html.includes('name="j_email"') || html.includes("login-form") || html.includes("Equasis - HomePage")) {
    const messageMatch = html.match(/<div[^>]+class="[^"]*(?:alert|warning|error)[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
      || html.match(/<span[^>]+class="[^"]*(?:alert|warning|error)[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const message = messageMatch?.[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    throw new Error(message || "Equasis login rejected credentials");
  }
  return `JSESSIONID=${match[1]}`;
}

async function equasisFetchShip(imo: string, cookie: string): Promise<Partial<EnrichResult>> {
  const body = new URLSearchParams({
    P_IMO: imo,
    P_ENTREE_HOME: "P_IMO",
  });
  const res = await fetch("https://www.equasis.org/EquasisWeb/restricted/ShipInfo?fs=Search", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
    },
    body: body.toString(),
  });
  const html = await res.text();
  if (isQuotaHtml(html)) throw new Error("Equasis quota reached");
  if (html.includes("j_email") || html.includes("Please login")) throw new Error("Equasis session expired");

  const result: Partial<EnrichResult> = {};
  const rowRegex = /<tr[^>]*>\s*<td[^>]*>([^<]*(?:owner|manager|DOC company)[^<]*)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi;
  let match;
  while ((match = rowRegex.exec(html)) !== null) {
    const role = match[1].trim().toLowerCase();
    const name = match[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const address = match[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const countryMatch = address.match(/([A-Z][A-Z\s]+?)\s*$/);
    const country = countryMatch ? countryMatch[1].trim() : undefined;

    if (role.includes("registered owner") && !result.owner) {
      result.owner = name;
      result.owner_country = country;
    } else if (role.includes("ship manager") && !result.manager) {
      result.manager = name;
    } else if (role.includes("doc company") && !result.doc_company) {
      result.doc_company = name;
    } else if (role.includes("ism manager") && !result.manager) {
      result.manager = name;
    }
  }
  return result;
}

async function handleEnrichVessel(body: any, supabaseUrl: string, serviceKey: string) {
  const imo = String(body?.imo || "").trim();
  const mmsi = body?.mmsi ? String(body.mmsi).trim() : undefined;
  const hasValidImo = imo && imo !== "0" && /^\d{6,8}$/.test(imo);
  const hasValidMmsi = !!(mmsi && /^\d{7,9}$/.test(mmsi));
  if (!hasValidImo && !hasValidMmsi) {
    return jsonResponse({ enrichment_status: "error", enrichment_error: "Provide valid IMO or MMSI" }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const result: EnrichResult = { imo: hasValidImo ? imo : "", enrichment_status: "ok" };

  try {
    if (!hasValidImo) {
      throw new Error("Fallback enrichment için IMO gerekiyor; ana enrich-vessel fonksiyonu kullanılmalı");
    }
    const { result: equasis } = await withEquasisAccount(async (acc) => {
      const cookie = await equasisLogin(acc.email, acc.password);
      if (!cookie) throw new Error("Equasis login failed");
      return await equasisFetchShip(imo, cookie);
    });
    Object.assign(result, equasis);
    if (!equasis.owner && !equasis.manager) {
      result.enrichment_status = "partial";
      result.enrichment_error = "Şirket bilgisi Equasis'te bulunamadı";
    }
  } catch (e) {
    console.error("[Equasis]", e);
    result.enrichment_status = "error";
    result.enrichment_error = `Equasis: ${e instanceof Error ? e.message : String(e)}`;
  }

  const updates = {
    owner: result.owner ?? null,
    manager: result.manager ?? null,
    doc_company: result.doc_company ?? null,
    owner_country: result.owner_country ?? null,
    enrichment_status: result.enrichment_status,
    enrichment_error: result.enrichment_error ?? null,
    enriched_at: new Date().toISOString(),
  };

  const { error } = mmsi
    ? await supabase.from("vessels").update(updates).eq("mmsi", mmsi)
    : await supabase.from("vessels").update(updates).eq("imo", imo);

  if (error) {
    console.error("[DB update]", error.message);
    const previous = result.enrichment_error ? `${result.enrichment_error} | ` : "";
    result.enrichment_error = `${previous}DB: ${error.message}. 'vessels' tablosuna enrichment kolonlarını eklemek için SQL migration'ı çalıştırın.`;
    if (result.enrichment_status === "ok") result.enrichment_status = "partial";
  }

  return jsonResponse(result);
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let body: any = null;
  try {
    body = await readOptionalJson(req);
  } catch (e) {
    return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 400);
  }

  const AIS_KEY = Deno.env.get("AISSTREAM_API_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!SUPABASE_URL || !SERVICE_KEY) {
    return jsonResponse({ error: "Missing Supabase env" }, 500);
  }

  if (body?.action === "enrich-vessel" || body?.imo) {
    return handleEnrichVessel(body, SUPABASE_URL, SERVICE_KEY);
  }

  // VPS sürümü: AIS verisi ais-collector.ts tarafından 7/24 toplanıyor.
  // Bu uç nokta artık sadece zenginleştirme yedeği olarak kullanılıyor.
  return jsonResponse({ ok: true, collector: "continuous", hasKey: !!AIS_KEY });
});
