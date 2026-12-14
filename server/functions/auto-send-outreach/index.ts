import { isTargetVessel } from "../../shared/turkishPorts.ts";
// Otomatik mail gönderimi - cron tarafından her 10 dakikada bir tetiklenir.
//
// Mantık (breadth-first):
//   - TR saati 08:00–20:00 dışında çık
//   - Bugün gönderim ≥ DAILY_LIMIT ise dur
//   - Tüm aday gemilerden, BUGÜNE KADAR EN AZ MAİL GİTMİŞ olanı seç
//     (eşitlikse en eski enrich edileni)
//   - O geminin enrich gününden itibaren izinli email penceresinde
//     (gün N → ilk N*5 email), henüz mail atılmamış ilk emailini bul
//   - Ek kural: o email adresi BUGÜN başka bir gemiye de gönderildiyse → atla
//   - 1 mail at, çık
//
// Bu sayede: 1 maili olan gemi 1 mail alır, 20 maili olan gemi tüm
// gemilerin sırası dönmeden 5'ini birden atmaz; gün içine yayılır.

import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DAILY_LIMIT = 80;
const EMAILS_PER_DAY_PER_VESSEL = 5;
const TZ = "Europe/Istanbul";
const ACTIVE_HOUR_START = 8;   // 08:00 dahil
const ACTIVE_HOUR_END = 20;    // 20:00 hariç

interface VesselEmail {
  company?: string;
  value: string;
  type?: string;
  confidence?: number;
  first_name?: string;
  last_name?: string;
  position?: string;
}

function getIstanbulNow(): { hour: number; dateStr: string } {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  let h = parseInt(get("hour"), 10);
  if (h === 24) h = 0;
  return { hour: h, dateStr: `${get("year")}-${get("month")}-${get("day")}` };
}

function daysSinceIstanbul(enrichedAtIso: string, todayDateStr: string): number {
  const enrichedDateStrInTZ = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(enrichedAtIso));
  const a = new Date(`${enrichedDateStrInTZ}T00:00:00+03:00`).getTime();
  const b = new Date(`${todayDateStr}T00:00:00+03:00`).getTime();
  return Math.max(0, Math.floor((b - a) / 86400000));
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response(JSON.stringify({ error: "Missing Supabase env" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  // 1. Saat kontrolü
  const { hour, dateStr } = getIstanbulNow();
  if (hour < ACTIVE_HOUR_START || hour >= ACTIVE_HOUR_END) {
    return new Response(JSON.stringify({ skipped: "outside_active_hours", hour }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const dayStartUtc = new Date(`${dateStr}T00:00:00+03:00`).toISOString();
  const dayEndUtc = new Date(`${dateStr}T23:59:59+03:00`).toISOString();

  // 2. Bugünkü gönderimleri ve adresleri çek
  const { data: todayLogs, error: logsErr } = await supabase
    .from("email_outreach_log")
    .select("recipient_email, mmsi")
    .eq("status", "sent")
    .gte("sent_at", dayStartUtc)
    .lte("sent_at", dayEndUtc);

  if (logsErr) {
    return new Response(JSON.stringify({ error: logsErr.message }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sentToday = todayLogs?.length ?? 0;
  if (sentToday >= DAILY_LIMIT) {
    return new Response(JSON.stringify({ skipped: "daily_limit", sentToday, limit: DAILY_LIMIT }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Bugün herhangi bir gemiye gönderilmiş email adresleri (cross-vessel dedup)
  const todayEmailSet = new Set(
    (todayLogs ?? []).map((r) => String(r.recipient_email).toLowerCase().trim()),
  );

  // 2b. Suppression list (engellenenler) — email + domain
  const { data: suppressionRows, error: supErr } = await supabase
    .from("email_suppression")
    .select("email, domain");

  if (supErr) {
    console.warn("[auto-send] suppression fetch error:", supErr.message);
  }

  const suppressedEmails = new Set<string>();
  const suppressedDomains = new Set<string>();
  for (const r of suppressionRows ?? []) {
    if (r.email) suppressedEmails.add(String(r.email).toLowerCase().trim());
    if (r.domain) suppressedDomains.add(String(r.domain).toLowerCase().trim());
  }

  function isSuppressed(addr: string): boolean {
    const a = addr.toLowerCase().trim();
    if (suppressedEmails.has(a)) return true;
    const dom = a.split("@")[1];
    if (dom && suppressedDomains.has(dom)) return true;
    return false;
  }

  // 3. Aday gemiler
  const { data: vessels, error: vErr } = await supabase
    .from("vessels")
    .select("mmsi, imo, name, ship_type, dimension_a, dimension_b, destination, owner, manager, doc_company, emails, enriched_at")
    .in("enrichment_status", ["ok", "completed", "partial"])
    .not("emails", "is", null)
    .not("enriched_at", "is", null)
    .order("enriched_at", { ascending: true })
    .limit(1000);

  if (vErr) {
    return new Response(JSON.stringify({ error: vErr.message }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (!vessels || vessels.length === 0) {
    return new Response(JSON.stringify({ skipped: "no_candidates" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // 4. Her gemi için: toplam gönderilmiş mail sayısını çek
  // (tüm zamanların sayısı — breadth-first sıralama için)
  // PAGINATION: Supabase default limit 1000 — tüm logları çekmek için range ile sayfala
  const sentByVessel = new Map<string, Set<string>>();
  const PAGE_SIZE = 1000;
  let from = 0;
  while (true) {
    const { data: page, error: pErr } = await supabase
      .from("email_outreach_log")
      .select("mmsi, recipient_email")
      .eq("status", "sent")
      .range(from, from + PAGE_SIZE - 1);

    if (pErr) {
      return new Response(JSON.stringify({ error: pErr.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    for (const log of page ?? []) {
      const m = String(log.mmsi);
      const e = String(log.recipient_email).toLowerCase().trim();
      if (!sentByVessel.has(m)) sentByVessel.set(m, new Set());
      sentByVessel.get(m)!.add(e);
    }

    if (!page || page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  // 5. Gemileri sırala: önce en az mail gitmiş, sonra en eski enrich
  const ranked = vessels.filter(v=>isTargetVessel(v))
    .map((v) => ({
      v,
      sentCount: sentByVessel.get(String(v.mmsi))?.size ?? 0,
    }))
    .sort((a, b) => {
      if (a.sentCount !== b.sentCount) return a.sentCount - b.sentCount;
      const ta = new Date(a.v.enriched_at!).getTime();
      const tb = new Date(b.v.enriched_at!).getTime();
      return ta - tb;
    });

  // 6. Sıralı gemilerden ilk uygun olanı bul
  for (const { v, sentCount } of ranked) {
    const emails = Array.isArray(v.emails) ? (v.emails as VesselEmail[]) : [];
    if (emails.length === 0) continue;

    // İzinli pencere: gün N → ilk N*5 email
    const daysSince = daysSinceIstanbul(v.enriched_at!, dateStr);
    const allowedEndIndex = (daysSince + 1) * EMAILS_PER_DAY_PER_VESSEL;
    const allowedSlice = emails.slice(0, Math.min(allowedEndIndex, emails.length));
    if (allowedSlice.length === 0) continue;

    // Bu geminin zaten gönderilmiş emailleri
    const vesselSent = sentByVessel.get(String(v.mmsi)) ?? new Set<string>();

    // İlk uygun emaili bul
    const nextEmail = allowedSlice.find((e) => {
      const addr = String(e?.value || "").toLowerCase().trim();
      if (!addr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) return false;
      if (vesselSent.has(addr)) return false;          // bu gemiye daha önce gitmiş
      if (todayEmailSet.has(addr)) return false;       // bugün başka bir gemiye gitmiş
      if (isSuppressed(addr)) return false;            // suppression list'te
      return true;
    });

    if (!nextEmail) continue;

    // 7. send-outreach-email function'ını çağır
    const company = nextEmail.company || v.owner || v.manager || v.doc_company || null;
    const sendBody = {
      sends: [{
        mmsi: v.mmsi,
        imo: v.imo,
        vessel_name: v.name,
        recipient_email: String(nextEmail.value).toLowerCase().trim(),
        recipient_company: company,
        recipient_first_name: nextEmail.first_name || null,
      }],
    };

    const sendRes = await fetch(`${SUPABASE_URL}/functions/v1/send-outreach-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SERVICE_KEY}`,
      },
      body: JSON.stringify(sendBody),
    });

    const sendJson = await sendRes.json().catch(() => ({}));
    console.log(`[auto-send] vessel=${v.mmsi} (sentCount=${sentCount}, day=${daysSince + 1}) email=${nextEmail.value} result=${JSON.stringify(sendJson)}`);

    // Duplicate (DB'de zaten 'sent' kaydı var ama in-memory cache'imizde yoktu)
    // → cache'e ekle ve sonraki aday gemiyle devam et
    const results = Array.isArray(sendJson?.results) ? sendJson.results : [];
    const isDuplicate = results.length > 0 && results.every((r: any) => r?.status === "duplicate");
    if (isDuplicate) {
      const addr = String(nextEmail.value).toLowerCase().trim();
      if (!sentByVessel.has(String(v.mmsi))) sentByVessel.set(String(v.mmsi), new Set());
      sentByVessel.get(String(v.mmsi))!.add(addr);
      continue;
    }

    return new Response(JSON.stringify({
      sent: true,
      mmsi: v.mmsi,
      vessel_name: v.name,
      vessel_sent_count_before: sentCount,
      day_of_vessel: daysSince + 1,
      email: nextEmail.value,
      sent_today_before: sentToday,
      result: sendJson,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ skipped: "all_exhausted_or_blocked", checked: vessels.length }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
