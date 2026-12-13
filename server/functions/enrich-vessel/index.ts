import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { withEquasisAccount, isQuotaHtml } from "../_shared/equasis-accounts.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FETCH_TIMEOUT_MS = {
  equasisHome: 10000,
  equasisLogin: 10000,
  equasisSearch: 10000,
  equasisShip: 12000,
  vesselFinder: 8000,
} as const;

async function fetchWithTimeout(
  input: string | URL | Request,
  init: RequestInit,
  timeoutMs: number,
  label: string,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    const isAbortError =
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      error.name === "AbortError";

    if (isAbortError) {
      throw new Error(`${label} timed out after ${timeoutMs}ms`);
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

interface EnrichResult {
  imo: string;
  owner?: string;
  manager?: string;
  doc_company?: string;
  owner_country?: string;
  enrichment_status: "ok" | "partial" | "error";
  enrichment_error?: string;
}

// ---------- Equasis Login + Scrape ----------
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Use getSetCookie() (Deno >= 1.30) which returns a proper string array — avoids
// the "split on comma" bug when Set-Cookie contains a date with a comma.
function readSetCookies(res: Response): string[] {
  // @ts-ignore - getSetCookie exists in Deno's Headers
  if (typeof (res.headers as any).getSetCookie === "function") {
    return (res.headers as any).getSetCookie();
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

function mergeCookies(jar: Record<string, string>, res: Response) {
  for (const raw of readSetCookies(res)) {
    const m = raw.match(/^([^=]+)=([^;]*)/);
    if (m) jar[m[1].trim()] = m[2].trim();
  }
}

function cookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
}

async function postEquasisLogin(jar: Record<string, string>, email: string, password: string, submitValue: "Login" | "Ok") {
  const body = new URLSearchParams({
    j_email: email,
    j_password: password,
    submit: submitValue,
  });

  const res = await fetchWithTimeout("https://www.equasis.org/EquasisWeb/authen/HomePage?fs=HomePage", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Origin": "https://www.equasis.org",
      "Referer": "https://www.equasis.org/EquasisWeb/public/HomePage?fs=HomePage",
      "Upgrade-Insecure-Requests": "1",
      "Cookie": cookieHeader(jar),
    },
    body: body.toString(),
    redirect: "follow",
  }, FETCH_TIMEOUT_MS.equasisLogin, "Equasis login");

  mergeCookies(jar, res);
  const html = await res.text();
  console.log("[Equasis] login attempt:", submitValue, "status:", res.status, "url:", res.url);
  return { res, html };
}

async function equasisLogin(email: string, password: string): Promise<string> {
  const jar: Record<string, string> = {};

  // 1) GET home page first to obtain JSESSIONID
  const homeRes = await fetchWithTimeout("https://www.equasis.org/EquasisWeb/public/HomePage?fs=HomePage", {
    method: "GET",
    headers: {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Upgrade-Insecure-Requests": "1",
    },
    redirect: "follow",
  }, FETCH_TIMEOUT_MS.equasisHome, "Equasis homepage");
  mergeCookies(jar, homeRes);
  const homeHtml = await homeRes.text();
  console.log("[Equasis] home status:", homeRes.status, "JSESSIONID:", jar["JSESSIONID"] ? "yes" : "no");

  if (/cf-browser-verification|challenge-platform|Just a moment/i.test(homeHtml)) {
    throw new Error("Cloudflare challenge — bot protection blocked the request");
  }
  // Free memory — we don't need the home HTML beyond the cf check
  // @ts-ignore
  void homeHtml;

  let loginHtml = "";
  let loginStatus = 0;
  let loginUrl = "";
  for (const submitValue of ["Login", "Ok"] as const) {
    const attempt = await postEquasisLogin(jar, email, password, submitValue);
    loginHtml = attempt.html;
    loginStatus = attempt.res.status;
    loginUrl = attempt.res.url;

    if (/Logout|My Equasis|Disconnect|Ship List|Search result|restricted\//i.test(loginHtml) || /\/restricted\//i.test(loginUrl)) {
      break;
    }
    if (loginStatus === 200 && !/name=["']j_password["']/i.test(loginHtml)) {
      break;
    }
  }

  // Failure indicators (per reference: "You have not registered" + visible login form)
  if (/You have not registered|Identification failed|Wrong password|incorrect email/i.test(loginHtml)) {
    throw new Error("Equasis credentials rejected (wrong email/password or account not active)");
  }
  // If page still shows the login form prominently, login failed
  if (/name=["']j_password["']/i.test(loginHtml) && !/Logout|My Equasis|Disconnect/i.test(loginHtml)) {
    // Try to extract any visible error message
    const msg = loginHtml.match(/<div[^>]+class="[^"]*(?:alert|error|warning|message)[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
      ?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    throw new Error(msg ? `Equasis login failed: ${msg}` : "Equasis login failed (still on login page)");
  }

  if (loginStatus >= 400) throw new Error(`Equasis login failed with status ${loginStatus}`);
  if (!jar["JSESSIONID"]) throw new Error("Equasis: no JSESSIONID after login");
  return cookieHeader(jar);
}

// Equasis simple search — uses the basic /restricted/Search?fs=Search endpoint
// which actually accepts MMSI / Name / IMO / CallSign via P_ENTREE_HOME selector.
// The "AdvancedSearch" endpoint requires a different Struts payload that returns
// CtrlGeneralError when called with our params, so we stick with simple search.
async function equasisSimpleSearch(
  cookie: string,
  field: "P_IMO" | "P_MMSI" | "P_NAME" | "P_CALLSIGN",
  value: string,
  vesselName?: string,
): Promise<string | null> {
  const commonHeaders = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cookie": cookie,
  };

  // Equasis simple search expects: P_ENTREE_HOME indicates which field is being queried,
  // then the matching P_* field carries the value. advanced=false keeps the simple flow.
  const params: Record<string, string> = {
    P_ENTREE_HOME: field,
    P_IMO: "",
    P_MMSI: "",
    P_NAME: "",
    P_CALLSIGN: "",
    advanced: "false",
  };
  params[field] = value;

  const res = await fetchWithTimeout(
    "https://www.equasis.org/EquasisWeb/restricted/Search?fs=Search",
    {
      method: "POST",
      headers: {
        ...commonHeaders,
        "Content-Type": "application/x-www-form-urlencoded",
        "Origin": "https://www.equasis.org",
        "Referer": "https://www.equasis.org/EquasisWeb/restricted/Search?fs=HomePage",
      },
      body: new URLSearchParams(params).toString(),
      redirect: "follow",
    },
    FETCH_TIMEOUT_MS.equasisSearch,
    `Equasis search ${field}`,
  );
  const html = await res.text();
  if (isQuotaHtml(html)) throw new Error("Equasis quota reached during search");
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  console.log("[Equasis] search status:", res.status, "len:", html.length, "field:", field, "title:", titleMatch);
  // İlk IMO pattern match'lerini logla
  const sample = html.slice(0, 3000);
  const imoHits = [...html.matchAll(/P_IMO[=\s"']+(\d{5,8})/gi)].slice(0, 5).map(m => m[1]);
  const gotoHits = [...html.matchAll(/gotoShipInfo\(['"]?(\d{7})['"]?\)/gi)].slice(0, 5).map(m => m[1]);
  console.log("[Equasis] IMO hits in page:", imoHits, "gotoShipInfo:", gotoHits);
  console.log("[Equasis] page sample (first 500):", sample.replace(/\s+/g, " ").slice(0, 500));

  if (/You have not registered|name=["']j_password["']/i.test(html)) {
    throw new Error("Equasis session expired during search");
  }
  if (/CtrlGeneralError/i.test(titleMatch || "")) {
    return null;
  }
  if (/No ship has been found|No result has been found|Your query returned no result/i.test(html)) {
    return null;
  }

  return extractImoFromEquasisHtml(html, vesselName);
}

async function equasisSearchByMmsi(mmsi: string, cookie: string, vesselName?: string): Promise<string | null> {
  // Try Advanced Ship Search first — it has a dedicated MMSI box that works reliably.
  try {
    const adv = await equasisAdvancedSearchMmsi(mmsi, cookie, vesselName);
    if (adv) return adv;
  } catch (e) {
    console.warn("[Equasis] advanced search failed, falling back to simple", e);
  }
  return equasisSimpleSearch(cookie, "P_MMSI", mmsi, vesselName);
}

// Equasis Advanced Ship Search — sayfayı önce GET edip hidden token'ları alır,
// sonra o token'larla POST gönderir. Böylece CSRF/Struts token sorunu ortadan kalkar.
async function equasisAdvancedSearchMmsi(
  mmsi: string,
  cookie: string,
  vesselName?: string,
): Promise<string | null> {
  const advUrl = "https://www.equasis.org/EquasisWeb/restricted/Search?fs=AdvancedSearch";
  const commonHeaders = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cookie": cookie,
  };

  // 1. Sayfayı GET et — hidden input'ları ve form action'ı parse et
  let pageHtml = "";
  try {
    const pageRes = await fetchWithTimeout(advUrl, {
      method: "GET",
      headers: commonHeaders,
      redirect: "follow",
    }, FETCH_TIMEOUT_MS.equasisSearch, "Equasis advanced search page GET");
    pageHtml = await pageRes.text();
    console.log("[Equasis] advanced page GET status:", pageRes.status, "len:", pageHtml.length);
  } catch (e) {
    console.warn("[Equasis] advanced page GET failed:", e);
  }

  // Sayfadaki tüm hidden input'ları topla (CSRF/Struts token dahil)
  const hiddenInputs: Record<string, string> = {};
  for (const m of pageHtml.matchAll(/<input[^>]+type=["']hidden["'][^>]*>/gi)) {
    const nameM = m[0].match(/name=["']([^"']+)["']/i);
    const valM  = m[0].match(/value=["']([^"']*)["']/i);
    if (nameM?.[1]) hiddenInputs[nameM[1]] = valM?.[1] ?? "";
  }
  // Form action URL'ini bul (Advanced Search formu)
  let formAction = advUrl;
  const forms = pageHtml.match(/<form[^>]*>/gi) || [];
  for (const f of forms) {
    const actionM = f.match(/action=["']([^"']+)["']/i);
    if (!actionM) continue;
    const lower = f.toLowerCase();
    // Ship/Advanced search formunu seç
    if (lower.includes("advanced") || lower.includes("ship") || lower.includes("p_mmsi")) {
      const url = actionM[1];
      formAction = url.startsWith("http") ? url : new URL(url, advUrl).toString();
      break;
    }
  }
  // Advanced search formunda MMSI alanı yoksa iptal et
  if (!/name=["']P_MMSI["']/i.test(pageHtml)) {
    console.warn("[Equasis] advanced form has no P_MMSI field — skipping");
    return null;
  }
  console.log("[Equasis] form action:", formAction);
  // Submit buton adını sayfadan çıkar
  const submitBtnMatch = pageHtml.match(/<input[^>]+type=["']submit["'][^>]+name=["']([^"']+)["']/i)
    || pageHtml.match(/<button[^>]+type=["']submit["'][^>]+name=["']([^"']+)["']/i);
  const submitBtnName = submitBtnMatch?.[1] ?? "buttonAdvancedSearch";
  const submitBtnValMatch = pageHtml.match(new RegExp(`name=["']${submitBtnName}["'][^>]*value=["']([^"']+)["']`, "i"));
  const submitBtnVal = submitBtnValMatch?.[1] ?? "Search";
  console.log("[Equasis] form token keys:", Object.keys(hiddenInputs).join(", ") || "none", "button:", submitBtnName, "=", submitBtnVal);
  console.log("[Equasis] hidden values — ongletActifSC:", hiddenInputs["ongletActifSC"], "Submit:", hiddenInputs["Submit"], "P_ENTREE_HOME_HIDDEN:", hiddenInputs["P_ENTREE_HOME_HIDDEN"]);

  // 2. Form parametrelerini oluştur
  const params: Record<string, string> = {
    ...hiddenInputs,       // hidden token'lar (varsa)
    P_PAGE: "1",
    P_PAGE_SHIP: "1",
    P_IMO: "",
    P_NAME: "",
    P_CALLSIGN: "",
    P_MMSI: mmsi,
    P_GT_GT: "",
    P_GT_LT: "",
    P_DW_GT: "",
    P_DW_LT: "",
    P_YB_GT: "",
    P_YB_LT: "",
    P_TYPE: "",
    P_CatTypeShip: "",
    P_Flag: "",
    P_Class: "",
    Search_Type: "Ship",
  };
  // Sadece hidden Submit yoksa buton adını ekle (çift Submit çakışmasını önle)
  if (!("Submit" in hiddenInputs) && submitBtnName) {
    params[submitBtnName] = submitBtnVal;
  }

  const res = await fetchWithTimeout(formAction, {
    method: "POST",
    headers: {
      ...commonHeaders,
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": "https://www.equasis.org",
      "Referer": advUrl,
    },
    body: new URLSearchParams(params).toString(),
    redirect: "follow",
  }, FETCH_TIMEOUT_MS.equasisSearch, "Equasis advanced MMSI POST");

  const html = await res.text();
  if (isQuotaHtml(html)) throw new Error("Equasis quota reached during advanced search");
  console.log("[Equasis] advanced MMSI search status:", res.status, "len:", html.length, "url:", res.url);

  if (/You have not registered|name=["']j_password["']/i.test(html)) {
    throw new Error("Equasis session expired during advanced search");
  }
  if (/CtrlGeneralError/i.test(html)) {
    // Hata mesajının gerçek içeriğini logla
    const errMatch = html.match(/<div[^>]*class=["'][^"']*(?:error|alert|message)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const errText = errMatch?.[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    console.warn("[Equasis] CtrlGeneralError. errText:", errText?.slice(0, 300) || "(none)");
    console.warn("[Equasis] response sample:", html.slice(0, 2000));
    return null;
  }
  if (/No ship has been found|No result has been found|Your query returned no result/i.test(html)) {
    return null;
  }

  return extractImoFromEquasisHtml(html, vesselName);
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function extractImoFromEquasisHtml(html: string, vesselName?: string): string | null {
  const patterns = [
    /P_IMO\.value\s*=\s*['"](\d{7})['"]/g,
    /name=["']P_IMO["'][^>]*value=["'](\d{7})["']/gi,
    /[?&]P_IMO=(\d{7})/g,
    /data-imo=["'](\d{7})["']/gi,
    /gotoShipInfo\(['"]?(\d{7})['"]?\)/gi,
  ];
  const candidates = new Set<string>();
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      if (match[1]) candidates.add(match[1]);
    }
  }

  if (vesselName) {
    const normalizedName = normalizeSearchText(vesselName);
    const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
    for (const row of rows) {
      const rowText = row.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
      if (!rowText) continue;
      if (normalizeSearchText(rowText).includes(normalizedName)) {
        for (const pattern of patterns) {
          const match = row.match(pattern);
          if (match?.[0]) {
            const digits = match[0].match(/(\d{7})/);
            if (digits?.[1]) return digits[1];
          }
        }
        const textMatch = rowText.match(/\b(\d{7})\b/);
        if (textMatch?.[1]) return textMatch[1];
      }
    }
  }

  return candidates.values().next().value ?? null;
}

async function equasisSearchByName(name: string, cookie: string): Promise<string | null> {
  const normalizedName = name.trim();
  if (normalizedName.length < 3) return null;
  return equasisSimpleSearch(cookie, "P_NAME", normalizedName, normalizedName);
}

async function equasisFetchShip(imo: string, cookie: string, debug = false): Promise<Partial<EnrichResult> & { _debug?: any }> {
  const commonHeaders = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cookie": cookie,
  };

  // Step 1: POST search to get ShipList — only need the referer URL, discard body ASAP.
  const searchRes = await fetchWithTimeout("https://www.equasis.org/EquasisWeb/restricted/Search?fs=Search", {
    method: "POST",
    headers: {
      ...commonHeaders,
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": "https://www.equasis.org",
      "Referer": "https://www.equasis.org/EquasisWeb/restricted/Search?fs=HomePage",
    },
    body: new URLSearchParams({ P_IMO: imo, P_ENTREE_HOME: "P_IMO", advanced: "false" }).toString(),
    redirect: "follow",
  }, FETCH_TIMEOUT_MS.equasisSearch, `Equasis ship pre-search ${imo}`);
  const searchUrl = searchRes.url;
  {
    const searchHtml = await searchRes.text();
    if (/You have not registered|name=["']j_password["']/i.test(searchHtml)) {
      throw new Error("Equasis session expired during search");
    }
    if (/No ship has been found|No result has been found/i.test(searchHtml)) {
      return debug ? { _debug: { stage: "search", status: searchRes.status, len: searchHtml.length } } : {};
    }
    // searchHtml dropped here -> eligible for GC before ShipInfo fetch
  }

  // Step 2: POST ShipInfo
  const shipRes = await fetchWithTimeout("https://www.equasis.org/EquasisWeb/restricted/ShipInfo?fs=ShipInfo", {
    method: "POST",
    headers: {
      ...commonHeaders,
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": "https://www.equasis.org",
      "Referer": searchUrl,
    },
    body: new URLSearchParams({ P_IMO: imo }).toString(),
    redirect: "follow",
  }, FETCH_TIMEOUT_MS.equasisShip, `Equasis ShipInfo POST ${imo}`);
  let shipHtml = await shipRes.text();
  let shipStatus = shipRes.status;
  let shipUrl = shipRes.url;
  console.log("[Equasis] shipinfo status:", shipStatus, "len:", shipHtml.length);

  // Fallback only if POST clearly failed. Free POST body BEFORE fetching the GET.
  if (shipHtml.length < 20000 || !/Registered owner|Ship manager|Company/i.test(shipHtml)) {
    shipHtml = "";
    const getRes = await fetchWithTimeout(`https://www.equasis.org/EquasisWeb/restricted/ShipInfo?fs=ShipInfo&P_IMO=${imo}`, {
      headers: { ...commonHeaders, "Referer": searchUrl },
      redirect: "follow",
    }, FETCH_TIMEOUT_MS.equasisShip, `Equasis ShipInfo GET ${imo}`);
    shipHtml = await getRes.text();
    shipUrl = getRes.url;
    shipStatus = getRes.status;
    console.log("[Equasis] shipinfo GET fallback status:", shipStatus, "len:", shipHtml.length);
  }

  if (isQuotaHtml(shipHtml)) throw new Error(`Equasis quota reached on ShipInfo ${imo}`);
  if (/You have not registered|name=["']j_password["']/i.test(shipHtml)) {
    throw new Error("Equasis session expired");
  }

  // Narrow down to the company table, then drop the full HTML to free memory.
  const companySection = shipHtml.match(/Company[\s\S]{0,200}?(<table[\s\S]*?<\/table>)/i);
  const tableHtml = companySection?.[1] || shipHtml.slice(0, 60000);
  const shipLen = shipHtml.length;
  const companyFound = !!companySection;
  shipHtml = "";

  const result: Partial<EnrichResult> & { _debug?: any } = {};

  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(tableHtml)) !== null) {
    const cells: string[] = [];
    let cm: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      cells.push(cm[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim());
    }
    if (cells.length < 4) continue;
    const role = (cells[1] || "").toLowerCase();
    const name = cells[2] || "";
    const addr = cells[3] || "";
    if (!role || !name) continue;
    const country = addr.match(/,\s*([A-Za-z][A-Za-z\s]+?)\s*\.?\s*$/)?.[1]?.trim();

    if (/registered\s*owner/.test(role) && !result.owner) {
      result.owner = name; result.owner_country = country;
    } else if (/ship\s*manager|commercial\s*manager/.test(role) && !result.manager) {
      result.manager = name;
    } else if (/doc\s*company/.test(role) && !result.doc_company) {
      result.doc_company = name;
    } else if (/ism\s*manager/.test(role) && !result.manager) {
      result.manager = name;
    }
  }

  if (debug) {
    result._debug = { shipStatus, shipUrl, shipLen, companySectionFound: companyFound };
  }

  return result;
}


// ---------- MMSI -> IMO resolution (multiple sources) ----------

async function resolveImoFromVesselFinder(mmsi: string): Promise<string | null> {
  try {
    const r = await fetchWithTimeout(`https://www.vesselfinder.com/api/pub/click/${encodeURIComponent(mmsi)}`, {
      headers: { "User-Agent": UA, "Accept": "application/json" },
    }, FETCH_TIMEOUT_MS.vesselFinder, `VesselFinder lookup ${mmsi}`);
    if (!r.ok) { console.warn("[VesselFinder] status", r.status); return null; }
    const data = await r.json().catch(() => null);
    if (!data) return null;
    const imo = data.imo ? String(data.imo) : (data[2] ? String(data[2]) : "");
    return /^\d{7}$/.test(imo) && imo !== "0000000" ? imo : null;
  } catch (e) {
    console.warn("[VesselFinder] error", e);
    return null;
  }
}

async function resolveImoFromMarineTraffic(mmsi: string): Promise<string | null> {
  try {
    const r = await fetchWithTimeout(
      `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${mmsi}`,
      { headers: { "User-Agent": UA, "Accept": "text/html,*/*" }, redirect: "follow" },
      8000, `MarineTraffic MMSI ${mmsi}`
    );
    // Redirect URL often contains /imo:XXXXXXX
    const imoInUrl = r.url.match(/\/imo[:/](\d{7})\b/i)?.[1];
    if (imoInUrl) { console.log("[MarineTraffic] IMO from redirect URL:", imoInUrl); return imoInUrl; }
    // Parse from page HTML as fallback
    const html = await r.text();
    const imoInHtml =
      html.match(/"imo"\s*:\s*"?(\d{7})"?/i)?.[1] ||
      html.match(/IMO[:\s]+(\d{7})/i)?.[1] ||
      html.match(/imo[:/](\d{7})/i)?.[1];
    if (imoInHtml) console.log("[MarineTraffic] IMO from HTML:", imoInHtml);
    return imoInHtml || null;
  } catch (e) {
    console.warn("[MarineTraffic] error", e);
    return null;
  }
}

// AIS stream'den doğrudan MMSI filtreli ShipStaticData bekle — en güvenilir yöntem.
// Gemi aktif yayın yapıyorsa 30 saniye içinde IMO'su gelir.
async function resolveImoFromAIS(mmsi: string, apiKey: string): Promise<string | null> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    const done = (imo: string | null) => {
      try { ws?.close(); } catch (_) { /* ignore */ }
      resolve(imo);
    };
    const timeout = setTimeout(() => { console.warn("[AIS] IMO resolve timeout for MMSI", mmsi); done(null); }, 30000);

    try {
      ws = new WebSocket("wss://stream.aisstream.io/v0/stream");
    } catch (e) {
      clearTimeout(timeout);
      resolve(null);
      return;
    }

    ws.onopen = () => {
      ws.send(JSON.stringify({
        Apikey: apiKey,
        BoundingBoxes: [[[-90, -180], [90, 180]]],
        FiltersShipMMSI: [mmsi],
        FilterMessageTypes: ["ShipStaticData"],
      }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(typeof event.data === "string" ? event.data : "{}");
        const imo = msg?.Message?.ShipStaticData?.ImoNumber;
        if (imo && /^\d{7}$/.test(String(imo)) && String(imo) !== "0000000") {
          clearTimeout(timeout);
          console.log("[AIS] resolved IMO from ShipStaticData:", imo, "for MMSI", mmsi);
          done(String(imo));
        }
      } catch (_) { /* ignore parse errors */ }
    };

    ws.onerror = () => { clearTimeout(timeout); done(null); };
    ws.onclose = () => { clearTimeout(timeout); resolve(null); };
  });
}

async function resolveImoFromMmsi(mmsi: string, aisApiKey?: string): Promise<{ imo?: string; name?: string } | null> {
  // 1. VesselFinder (hızlı, ~1s)
  const vfImo = await resolveImoFromVesselFinder(mmsi);
  if (vfImo) return { imo: vfImo };

  // 2. MarineTraffic redirect (~2s)
  const mtImo = await resolveImoFromMarineTraffic(mmsi);
  if (mtImo) return { imo: mtImo };

  // 3. AIS stream — gemi aktif yayın yapıyorsa ShipStaticData içinde IMO gelir (~30s)
  if (aisApiKey) {
    const aisImo = await resolveImoFromAIS(mmsi, aisApiKey);
    if (aisImo) return { imo: aisImo };
  }

  return null;
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    // Equasis credentials are read by withEquasisAccount (supports rotation across EQUASIS_EMAIL / EQUASIS_EMAIL_2 ...).
    const AIS_KEY = Deno.env.get("AISSTREAM_API_KEY");

    if (!SUPABASE_URL || !SERVICE_KEY) {
      return new Response(JSON.stringify({ error: "Missing Supabase env" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let imo: string;
    let mmsi: string | undefined;
    let vesselName: string | undefined;
    let debug = false;
    try {
      const body = await req.json();
      imo = String(body.imo || "").trim();
      mmsi = body.mmsi ? String(body.mmsi).trim() : undefined;
      vesselName = body.name ? String(body.name).trim() : undefined;
      debug = body.debug === true;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const hasValidImo = imo && imo !== "0" && /^\d{6,8}$/.test(imo);
    const hasValidMmsi = mmsi && /^\d{7,9}$/.test(mmsi);
    if (!hasValidImo && !hasValidMmsi) {
      return new Response(JSON.stringify({ error: "Provide valid IMO (6-8 digits) or MMSI (7-9 digits)" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
    const result: EnrichResult & { _debug?: any } = { imo: imo || "", enrichment_status: "ok" };

    // 1. Equasis (with multi-account rotation: weekly primary + quota fallback)
    try {
      // Only use stored IMO if it's a valid 7-digit IMO (real IMOs are exactly 7 digits)
      if (!vesselName && mmsi) {
        const { data: vesselRow } = await supabase
          .from("vessels")
          .select("name, imo")
          .eq("mmsi", mmsi)
          .maybeSingle();
        vesselName = vesselRow?.name?.trim() || vesselName;
        if (!hasValidImo && vesselRow?.imo && /^\d{7}$/.test(String(vesselRow.imo).trim())) {
          imo = String(vesselRow.imo).trim();
        }
      }

      const { result: equasisOutcome } = await withEquasisAccount(async (acc) => {
        const cookie = await equasisLogin(acc.email, acc.password);

        // Resolve IMO from MMSI with Equasis Advanced Search first.
        // Fallbacks stay quick to avoid long-running worker executions.
        let resolvedImo = hasValidImo && /^\d{7}$/.test(imo!) ? imo : "";

        if (!resolvedImo && hasValidMmsi) {
          const found = await equasisSearchByMmsi(mmsi!, cookie, vesselName);
          if (found) {
            resolvedImo = found;
            console.log("[Equasis] resolved IMO from MMSI", mmsi, "->", resolvedImo);
          }
        }
        if (!resolvedImo && hasValidMmsi) {
          const resolved = await resolveImoFromMmsi(mmsi!, undefined);
          if (resolved?.imo) {
            resolvedImo = resolved.imo;
            if (!vesselName && resolved.name) vesselName = resolved.name;
            console.log("[resolveImo] resolved IMO from MMSI", mmsi, "->", resolvedImo);
          }
        }
        if (!resolvedImo) {
          throw new Error(`MMSI ${mmsi || "—"} için IMO çözümlenemedi (önce Equasis MMSI araması, sonra hızlı fallback kaynakları denendi).`);
        }

        const eq = await equasisFetchShip(resolvedImo, cookie, debug);
        return { resolvedImo, eq };
      });

      const { resolvedImo, eq } = equasisOutcome;
      result.imo = resolvedImo;
      const { _debug, ...eqClean } = eq as any;
      Object.assign(result, eqClean);
      if (debug && _debug) result._debug = _debug;
      if (!eq.owner && !eq.manager) {
        result.enrichment_status = "partial";
        result.enrichment_error = "Şirket bilgisi Equasis'te bulunamadı";
      }
    } catch (e) {
      console.error("[Equasis]", e);
      result.enrichment_status = "error";
      result.enrichment_error = `Equasis: ${e instanceof Error ? e.message : String(e)}`;
    }

    // 1b. NVOCC / Freight Forwarder filtresi — şirket adına göre
    const NVOCC_RE = /\b(nvocc|freight\s*forwarder|forwarding|logistics|shipping\s*line|liner\s*agency|forwarder)\b/i;
    const companyForCheck = `${result.owner ?? ""} ${result.manager ?? ""} ${result.doc_company ?? ""}`.trim();
    if (companyForCheck && NVOCC_RE.test(companyForCheck)) {
      console.log(`[NVOCC filter] vessel skipped — company looks like forwarder/nvocc: ${companyForCheck}`);
      result.enrichment_status = "error";
      result.enrichment_error = `NVOCC/Forwarder filtresi: ${companyForCheck}`;
    }

    // 4. Save to DB
    const hasValidImoInput = imo && imo !== "0" && /^\d{6,8}$/.test(imo);
    const updates: Record<string, any> = {
      owner: result.owner ?? null,
      manager: result.manager ?? null,
      doc_company: result.doc_company ?? null,
      owner_country: result.owner_country ?? null,
      enrichment_status: result.enrichment_status,
      enrichment_error: result.enrichment_error ?? null,
      enriched_at: new Date().toISOString(),
    };
    // If we resolved IMO from MMSI, persist it back
    if (result.imo && (!hasValidImoInput || imo !== result.imo)) {
      updates.imo = result.imo;
    }

    let updateErr: any = null;
    try {
      if (mmsi) {
        const { error } = await supabase.from("vessels").update(updates).eq("mmsi", mmsi);
        updateErr = error;
      } else {
        const { error } = await supabase.from("vessels").update(updates).eq("imo", imo);
        updateErr = error;
      }
    } catch (e) {
      updateErr = e;
    }
    if (updateErr) {
      console.error("[DB update]", updateErr.message || updateErr);
      const prevErr = result.enrichment_error ? result.enrichment_error + " | " : "";
      result.enrichment_error = prevErr + `DB: ${updateErr.message || updateErr}`;
      if (result.enrichment_status === "ok") result.enrichment_status = "partial";
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("[enrich-vessel] fatal:", e);
    return new Response(JSON.stringify({
      enrichment_status: "error",
      enrichment_error: `Fatal: ${e instanceof Error ? e.message : String(e)}`,
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
