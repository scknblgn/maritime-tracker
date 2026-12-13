// Edge function: AIS collection + vessel enrichment fallback endpoint.
import { createClient } from "npm:@supabase/supabase-js@2";
import { withEquasisAccount, isQuotaHtml } from "../_shared/equasis-accounts.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const TURKEY_BBOX: [[number, number], [number, number]] = [
  [35.5, 25.5],
  [46.5, 45.0],
];

const COLLECT_DURATION_MS = 50_000;
const FLUSH_INTERVAL_MS = 10_000;

interface PendingVessel {
  mmsi: string;
  name?: string;
  imo?: string;
  call_sign?: string;
  ship_type?: number;
  destination?: string;
  eta?: string;
  last_seen_at: string;
}

interface EnrichResult {
  imo: string;
  owner?: string;
  manager?: string;
  doc_company?: string;
  owner_country?: string;
  company_website?: string;
  emails?: Array<{ value: string; type?: string; confidence?: number; first_name?: string; last_name?: string; position?: string }>;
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

async function findCompanyWebsite(companyName: string): Promise<string | null> {
  const query = encodeURIComponent(`${companyName} shipping official site`);
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${query}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" },
    });
    const html = await res.text();
    const match = html.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"/);
    if (!match) return null;
    let url = match[1];
    const redirect = url.match(/[?&]uddg=([^&]+)/);
    if (redirect) url = decodeURIComponent(redirect[1]);
    const parsed = new URL(url);
    const blacklist = ["facebook.com", "linkedin.com", "twitter.com", "x.com", "marinetraffic.com", "vesselfinder.com", "equasis.org", "wikipedia.org", "youtube.com", "instagram.com"];
    if (blacklist.some((host) => parsed.hostname.includes(host))) return null;
    return parsed.hostname.replace(/^www\./, "");
  } catch (e) {
    console.error("[DDG] error:", e);
    return null;
  }
}

async function hunterDomainSearch(domain: string, apiKey: string) {
  const url = `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(domain)}&limit=10&api_key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Hunter ${res.status}: ${text.slice(0, 200)}`);
  }
  const json = await res.json();
  return json.data?.emails || [];
}

async function handleEnrichVessel(body: any, supabaseUrl: string, serviceKey: string) {
  const imo = String(body?.imo || "").trim();
  const mmsi = body?.mmsi ? String(body.mmsi).trim() : undefined;
  const hasValidImo = imo && imo !== "0" && /^\d{6,8}$/.test(imo);
  const hasValidMmsi = !!(mmsi && /^\d{7,9}$/.test(mmsi));
  if (!hasValidImo && !hasValidMmsi) {
    return jsonResponse({ enrichment_status: "error", enrichment_error: "Provide valid IMO or MMSI" }, 400);
  }

  const hunterKey = Deno.env.get("HUNTER_API_KEY");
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

  const company = result.manager || result.owner;
  if (company) {
    const domain = await findCompanyWebsite(company);
    if (domain) result.company_website = domain;
  }

  if (result.company_website && hunterKey) {
    try {
      const emails = await hunterDomainSearch(result.company_website, hunterKey);
      result.emails = emails.map((email: any) => ({
        value: email.value,
        type: email.type,
        confidence: email.confidence,
        first_name: email.first_name,
        last_name: email.last_name,
        position: email.position,
      }));
    } catch (e) {
      console.error("[Hunter]", e);
      const previous = result.enrichment_error ? `${result.enrichment_error} | ` : "";
      result.enrichment_error = `${previous}Hunter: ${e instanceof Error ? e.message : String(e)}`;
      if (result.enrichment_status === "ok") result.enrichment_status = "partial";
    }
  }

  const updates = {
    owner: result.owner ?? null,
    manager: result.manager ?? null,
    doc_company: result.doc_company ?? null,
    owner_country: result.owner_country ?? null,
    company_website: result.company_website ?? null,
    emails: result.emails ?? null,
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

export default (async (req) => {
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

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
  const pending = new Map<string, PendingVessel>();
  let messageCount = 0;
  let savedCount = 0;

  const flush = async () => {
    if (pending.size === 0) return 0;
    const items = Array.from(pending.values());
    pending.clear();
    const { error } = await supabase
      .from("vessels")
      .upsert(items, { onConflict: "mmsi" });
    if (error) {
      console.error("[Flush] error:", error.message);
      return 0;
    }
    savedCount += items.length;
    return items.length;
  };

  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { error: delErr, count: delCount } = await supabase
    .from("vessels")
    .delete({ count: "exact" })
    .lt("last_seen_at", cutoff);
  if (delErr) console.error("[Cleanup] error:", delErr.message);
  else console.log(`[Cleanup] deleted ${delCount ?? 0} old vessels`);

  const result = await new Promise<{ messages: number; saved: number }>((resolve) => {
    let ws: WebSocket;
    let flushTimer: number | undefined;
    let stopTimer: number | undefined;
    let resolved = false;

    const finish = async () => {
      if (resolved) return;
      resolved = true;
      if (flushTimer) clearInterval(flushTimer);
      if (stopTimer) clearTimeout(stopTimer);
      try { ws?.close(); } catch (_) { /* ignore */ }
      await flush();
      resolve({ messages: messageCount, saved: savedCount });
    };

    try {
      ws = new WebSocket("wss://stream.aisstream.io/v0/stream");
    } catch (e) {
      console.error("[WS] connect threw:", e);
      resolved = true;
      resolve({ messages: 0, saved: 0 });
      return;
    }

    ws.onopen = () => {
      console.log("[WS] connected, subscribing...");
      ws.send(JSON.stringify({
        APIkey: AIS_KEY,
        BoundingBoxes: [TURKEY_BBOX],
        FilterMessageTypes: ["PositionReport", "ShipStaticData"],
      }));
      flushTimer = setInterval(() => { flush(); }, FLUSH_INTERVAL_MS) as unknown as number;
      stopTimer = setTimeout(finish, COLLECT_DURATION_MS) as unknown as number;
    };

    ws.binaryType = "arraybuffer";
    ws.onmessage = async (event) => {
      try {
        let raw: string;
        const data = event.data;
        if (typeof data === "string") {
          raw = data;
        } else if (data instanceof ArrayBuffer) {
          raw = new TextDecoder().decode(new Uint8Array(data));
        } else if (data instanceof Blob) {
          raw = await data.text();
        } else {
          raw = String(data);
        }
        const msg = JSON.parse(raw);
        messageCount++;
        const mmsi = msg.MetaData?.MMSI_String || String(msg.MetaData?.MMSI || "");
        if (!mmsi) return;

        const existing = pending.get(mmsi) ?? {
          mmsi,
          last_seen_at: new Date().toISOString(),
        };

        const name = msg.MetaData?.ShipName?.trim();
        if (name) existing.name = name;
        existing.last_seen_at = msg.MetaData?.time_utc
          ? new Date(msg.MetaData.time_utc).toISOString()
          : new Date().toISOString();

        const sd = msg.Message?.ShipStaticData;
        if (sd) {
          if (sd.ImoNumber) existing.imo = String(sd.ImoNumber);
          if (sd.CallSign?.trim()) existing.call_sign = sd.CallSign.trim();
          if (typeof sd.Type === "number") existing.ship_type = sd.Type;
          if (sd.Destination?.trim()) existing.destination = sd.Destination.trim();
          if (sd.Eta) existing.eta = JSON.stringify(sd.Eta);
        }

        pending.set(mmsi, existing);
      } catch (e) {
        console.error("[WS] parse error:", e);
      }
    };

    ws.onerror = (e) => console.error("[WS] error:", e);
    ws.onclose = () => { console.log("[WS] closed"); finish(); };
  });

  return jsonResponse({
    ok: true,
    messages: result.messages,
    saved: result.saved,
    cleaned: delCount ?? 0,
  });
});
