// Maritime Tracker fonksiyon sunucusu.
// Supabase Edge Functions'ın yerini alır: aynı fonksiyonlar /functions/v1/<ad> adresinde
// çalışır. Ayrıca zamanlanmış işleri (pg_cron yerine), 7/24 AIS toplayıcıyı ve site
// girişini yönetir. Dışarıya doğrudan açılmaz; önünde Caddy vardır.

import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { signJwt } from "./lib/jwt.ts";
import { handleAuth, logSetupCodeIfNeeded } from "./lib/auth.ts";
import { handleAdmin } from "./lib/admin.ts";
import { getSetting, loadSettings, saveSetting } from "./lib/settings.ts";
import { aisStats, startAisCollector } from "./lib/ais-collector.ts";
import { refreshPrograms, schedules } from "./lib/port-schedules.ts";
import { migrateFromLegacy } from "./lib/migrate.ts";
import { searchBudget, settingsUsageStore } from "./lib/search-budget.ts";
import { ensureSchema } from "./lib/schema-migrate.ts";
import { backfillCompaniesFromDb, cleanupJunkEmailsFromDb } from "./lib/company-store.ts";
import { syncMrvFromEmsa } from "./lib/mrv-import.ts";
import { backfillVesselVisitsFromDb } from "./lib/vessel-visits.ts";
import { maybeSendDailyReport } from "./lib/daily-report-email.ts";
import { runWhatsappWebsiteScan } from "./functions/scan-whatsapp/index.ts";

// Gizli değerler dosyadan da okunabilir: JWT_SECRET_FILE=/secrets/jwt_secret gibi
for (const [k, v] of Object.entries(Deno.env.toObject())) {
  if (k.endsWith("_FILE") && v.startsWith("/secrets/")) {
    try {
      Deno.env.set(k.slice(0, -5), (await Deno.readTextFile(v)).trim());
    } catch (e) {
      console.error(`[env] ${v} okunamadı:`, e);
    }
  }
}

const PORT = Number(Deno.env.get("PORT") || 8000);
const POSTGREST_URL = Deno.env.get("POSTGREST_URL") || "http://postgrest:3000";
const JWT_SECRET = Deno.env.get("JWT_SECRET");
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error("JWT_SECRET en az 32 karakter olmalı");

// Fonksiyonların beklediği Supabase ortam değişkenleri: veritabanına bu sunucu
// üzerinden (aşağıdaki /rest/v1 vekili) service_role yetkisiyle erişirler.
const serviceKey = await signJwt({ role: "service_role", iss: "maritime-tracker" }, JWT_SECRET);
Deno.env.set("SUPABASE_URL", `http://127.0.0.1:${PORT}`);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", serviceKey);

type Handler = (req: Request) => Response | Promise<Response>;
const FUNCTION_NAMES = [
  "collect-ais",
  "enrich-vessel",
  "auto-enrich",
  "batch-enrich",
  "send-outreach-email",
  "auto-send-outreach",
  "export-companies-csv",
  "reports",
  "scan-whatsapp",
  "resend-webhook",
  "unsubscribe",
] as const;
const handlers: Record<string, Handler> = {};
for (const name of FUNCTION_NAMES) {
  handlers[name] = (await import(`./functions/${name}/index.ts`)).default;
}

handlers["port-schedules"] = schedules;

const db = createClient(`http://127.0.0.1:${PORT}`, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ---------- Zamanlanmış işler ----------
const jobState: Record<string, { lastRun?: string; lastResult?: string; running?: boolean }> = {};

async function runJob(name: string, fn: () => Promise<unknown>) {
  const st = (jobState[name] ||= {});
  if (st.running) return;
  st.running = true;
  try {
    const out = await fn();
    st.lastResult = JSON.stringify(out).slice(0, 300);
  } catch (e) {
    st.lastResult = `HATA: ${e instanceof Error ? e.message : String(e)}`;
    console.error(`[job ${name}]`, e);
  } finally {
    st.lastRun = new Date().toISOString();
    st.running = false;
  }
}

async function callFunction(name: string, body: unknown = {}) {
  const res = await handlers[name](
    new Request(`http://internal/functions/v1/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify(body),
    }),
  );
  return await res.json().catch(() => ({ status: res.status }));
}

// enabledFlag verilirse iş, ayar sayfasında açık olduğu sürece çalışır
function every(ms: number, name: string, fn: () => Promise<unknown>, enabledFlag?: string) {
  jobState[name] = { lastResult: "henüz çalışmadı" };
  setInterval(() => {
    if (enabledFlag && getSetting(enabledFlag) !== "true") {
      jobState[name].lastResult = "kapalı (Ayarlar sayfasından açılır)";
      return;
    }
    runJob(name, fn);
  }, ms);
}

const flag = (n: string) => Deno.env.get(n) === "true";
let aisStarted = false;
function maybeStartAis() {
  const aisKey = getSetting("AISSTREAM_API_KEY");
  if (aisStarted || !aisKey || Deno.env.get("AIS_COLLECTOR_ENABLED") === "false") return;
  aisStarted = true;
  startAisCollector(db, aisKey);
}

async function cleanupOldVessels() {
  // Supabase sürümündeki gibi: 7 gündür görülmeyen gemiler silinir
  const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { count, error } = await db.from("vessels").delete({ count: "exact" }).lt("last_seen_at", cutoff);
  if (error) throw new Error(error.message);
  return { deleted: count ?? 0 };
}

async function startBackground() {
  try {
    await ensureSchema();
  } catch (e) {
    console.error("[schema] açılış migration hatası:", e);
  }

  // PostgREST hazır olana kadar ayarları okumayı dene
  for (let i = 0; ; i++) {
    try {
      await loadSettings(db);
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  logSetupCodeIfNeeded();
  await searchBudget.load(settingsUsageStore(db)).catch((e) => console.warn("[search-budget]", e));

  if (getSetting("DAILY_REPORT_ENABLED") === undefined) {
    await saveSetting(db, "DAILY_REPORT_ENABLED", "true").catch((e) =>
      console.warn("[daily-report] varsayılan ayar yazılamadı:", e)
    );
  }

  try {
    await runJob("cleanup_junk_emails", () => cleanupJunkEmailsFromDb(db));
    console.log("[cleanup]", jobState.cleanup_junk_emails?.lastResult);
  } catch (e) {
    console.warn("[cleanup] çöp e-posta temizliği atlandı:", e);
  }

  try {
    await runJob("companies_backfill", () => backfillCompaniesFromDb(db));
    console.log("[companies]", jobState.companies_backfill?.lastResult);
  } catch (e) {
    console.warn("[companies] ilk doldurma atlandı:", e);
  }

  try {
    await runJob("vessel_visits_backfill", () => backfillVesselVisitsFromDb(db));
    console.log("[visits]", jobState.vessel_visits_backfill?.lastResult);
  } catch (e) {
    console.warn("[visits] ilk ziyaret doldurma atlandı:", e);
  }

  if (flag("MIGRATE_FROM_LEGACY")) {
    const { count } = await db.from("vessels").select("id", { count: "exact", head: true });
    if ((count ?? 0) === 0) {
      console.log("[migrate] eski Supabase verisi alınıyor...");
      await runJob("migrate", () => migrateFromLegacy(db));
      console.log("[migrate]", jobState.migrate?.lastResult);
    } else {
      jobState.migrate = { lastResult: `atlandı: tabloda zaten ${count} gemi var` };
    }
  }

  maybeStartAis();
  refreshPrograms();
  setInterval(refreshPrograms, 30 * 60_000);
  if (!aisStarted) console.warn("[ais] AISSTREAM_API_KEY yok, toplayıcı bekliyor");

  every(30 * 60_000, "auto-enrich", () => callFunction("auto-enrich"), "AUTO_ENRICH_ENABLED");
  every(
    15 * 60_000,
    "auto-send-outreach",
    () => callFunction("auto-send-outreach", { mode: "primary" }),
    "AUTO_SEND_ENABLED",
  );
  jobState["auto-send-followups"] = { lastResult: "henüz çalışmadı" };
  setTimeout(() => {
    every(
      15 * 60_000,
      "auto-send-followups",
      () => callFunction("auto-send-outreach", { mode: "followup" }),
      "AUTO_SEND_ENABLED",
    );
  }, 2 * 60_000);
  every(60 * 60_000, "cleanup-old-vessels", cleanupOldVessels);
  every(24 * 60 * 60_000, "mrv-auto-sync", () => syncMrvFromEmsa(db));
  every(15 * 60_000, "daily-summary-email", () => maybeSendDailyReport(db), "DAILY_REPORT_ENABLED");
  void runJob("mrv-auto-sync", () => syncMrvFromEmsa(db));
  if (getSetting("WHATSAPP_INITIAL_SCAN_DONE") !== "true") {
    void runJob("whatsapp_initial_scan", () =>
      runWhatsappWebsiteScan(db, 150, { markInitialDone: true })
    );
  }
}

function statusInfo() {
  return { ais: aisStats, geminiSearch: searchBudget.snapshot(), jobs: jobState, time: new Date().toISOString() };
}

// ---------- HTTP ----------
const PUBLIC_FUNCTIONS = new Set(["unsubscribe", "resend-webhook"]);

async function proxyToPostgrest(req: Request, url: URL): Promise<Response> {
  const target = POSTGREST_URL + url.pathname.replace(/^\/rest\/v1/, "") + url.search;
  const headers = new Headers(req.headers);
  headers.delete("host");
  headers.delete("apikey");
  const res = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
  });
  return new Response(res.body, { status: res.status, headers: res.headers });
}

function isInternal(req: Request, info: Deno.ServeHandlerInfo): boolean {
  // /rest/v1 vekili sadece sunucunun kendi fonksiyonları içindir
  const addr = info.remoteAddr as Deno.NetAddr;
  return addr.hostname === "127.0.0.1" || addr.hostname === "::1";
}

Deno.serve({ port: PORT, hostname: "0.0.0.0" }, async (req, info) => {
  const url = new URL(req.url);
  try {
    if (url.pathname.startsWith("/auth/")) {
      const r = await handleAuth(req, url, db);
      if (r) return r;
    }

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    if (url.pathname.startsWith("/admin")) {
      const r = await handleAdmin(req, url, db, statusInfo, maybeStartAis);
      if (r) return r;
    }

    if (url.pathname === "/status") {
      // Caddy bu adresi giriş korumasının arkasında sunar
      return Response.json(statusInfo());
    }

    if (url.pathname.startsWith("/rest/v1/")) {
      if (!isInternal(req, info)) return new Response("Forbidden", { status: 403 });
      return await proxyToPostgrest(req, url);
    }

    const m = url.pathname.match(/^\/functions\/v1\/([a-z0-9-]+)\/?$/);
    if (m && handlers[m[1]]) {
      // Caddy, korumalı fonksiyonları sadece giriş yapılmışsa buraya iletir.
      // Ek güvenlik: herkese açık olmayan fonksiyonlara dışarıdan gelen istek
      // Caddy'nin eklediği başlığı taşımalıdır.
      if (!PUBLIC_FUNCTIONS.has(m[1]) && !isInternal(req, info) && req.headers.get("x-mt-authed") !== "1") {
        return new Response("Unauthorized", { status: 401 });
      }
      return await handlers[m[1]](req);
    }

    return new Response("Not found", { status: 404 });
  } catch (e) {
    console.error("[http]", url.pathname, e);
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
});

startBackground().catch((e) => console.error("[startup]", e));
