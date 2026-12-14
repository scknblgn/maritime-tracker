// Otomatik mail gönderimi — iki bağımsız kanal ile çalışır:
//   - "primary": 15 dakikada bir yeni gemilerin ilk mail adresine atar (07:00–20:00)
//   - "followup": 2 saat sonra aynı geminin diğer departman adreslerine atar (gemi başı günde max 3)

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import {
  type CandidateVessel,
  type OutreachMode,
  selectNextOutreachCandidate,
  type SentOutreachLog,
} from "../../lib/outreach-scheduler.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAGE_SIZE = 1000;
const MAX_DUPLICATE_RETRIES = 20;

let runChain: Promise<void> = Promise.resolve();

function withRunLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = runChain;
  let release!: () => void;
  runChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => release());
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function fetchCandidateVessels(supabase: SupabaseClient): Promise<CandidateVessel[]> {
  const all: CandidateVessel[] = [];
  let lastId: string | null = null;
  while (true) {
    let query = supabase
      .from("vessels")
      .select(
        "id, mmsi, imo, name, ship_type, dimension_a, dimension_b, destination, eta, owner, manager, doc_company, emails, enriched_at",
      )
      .in("enrichment_status", ["ok", "completed", "partial"])
      .not("emails", "is", null)
      .not("enriched_at", "is", null)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);

    if (lastId) query = query.gt("id", lastId);

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const page = (data ?? []) as CandidateVessel[];
    if (page.length === 0) break;
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    lastId = page[page.length - 1].id ?? null;
    if (!lastId) break;
  }
  return all;
}

async function fetchSentOutreachLogs(supabase: SupabaseClient): Promise<SentOutreachLog[]> {
  const all: SentOutreachLog[] = [];
  let lastId: string | null = null;
  while (true) {
    let query = supabase
      .from("email_outreach_log")
      .select("id, mmsi, recipient_email, sent_at")
      .eq("status", "sent")
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);

    if (lastId) query = query.gt("id", lastId);

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    const page = (data ?? []) as SentOutreachLog[];
    if (page.length === 0) break;
    all.push(...page);
    if (page.length < PAGE_SIZE) break;
    lastId = page[page.length - 1].id ?? null;
    if (!lastId) break;
  }
  return all;
}

async function parseMode(req: Request): Promise<OutreachMode> {
  if (req.method !== "POST") return "primary";
  try {
    const body = (await req.json()) as { mode?: unknown };
    return body?.mode === "followup" ? "followup" : "primary";
  } catch {
    return "primary";
  }
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return jsonRes({ error: "Missing Supabase env" }, 500);
  }

  const mode = await parseMode(req);

  return await withRunLock(async () => {
    const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

    const [vessels, sentLogs, suppressionRes] = await Promise.all([
      fetchCandidateVessels(supabase),
      fetchSentOutreachLogs(supabase),
      supabase.from("email_suppression").select("email, domain"),
    ]);

    if (suppressionRes.error) {
      console.warn("[auto-send] suppression fetch error:", suppressionRes.error.message);
    }

    const suppressedEmails = new Set<string>();
    const suppressedDomains = new Set<string>();
    for (const r of suppressionRes.data ?? []) {
      if (r.email) suppressedEmails.add(String(r.email).toLowerCase().trim());
      if (r.domain) suppressedDomains.add(String(r.domain).toLowerCase().trim());
    }

    const extraSkippedPairs = new Set<string>();

    for (let attempt = 0; attempt < MAX_DUPLICATE_RETRIES; attempt++) {
      const plan = selectNextOutreachCandidate({
        mode,
        vessels,
        sentLogs,
        suppression: { emails: suppressedEmails, domains: suppressedDomains },
        extraSkippedPairs,
      });

      if (!plan.pick) {
        return jsonRes({
          skipped: plan.skipped,
          mode,
          stats: plan.stats,
        });
      }

      const { pick, stats } = plan;
      const company = pick.email.company || pick.vessel.owner || pick.vessel.manager || pick.vessel.doc_company || null;
      const sendBody = {
        sends: [{
          mmsi: pick.vessel.mmsi,
          imo: pick.vessel.imo,
          vessel_name: pick.vessel.name,
          recipient_email: pick.addr,
          recipient_company: company,
          recipient_first_name: pick.email.first_name || null,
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
      console.log(
        `[auto-send:${mode}] vessel=${pick.vessel.mmsi} (totalBefore=${pick.sentTotalBefore}, todayBefore=${pick.sentTodayBefore}, eta=${pick.etaCategory}) email=${pick.addr} result=${JSON.stringify(sendJson)}`,
      );

      const results = Array.isArray(sendJson?.results) ? sendJson.results : [];
      const isDuplicate = results.length > 0 &&
        results.every((r: { status?: string }) => r?.status === "duplicate");

      if (isDuplicate) {
        extraSkippedPairs.add(`${pick.vessel.mmsi}::${pick.addr}`);
        continue;
      }

      return jsonRes({
        sent: true,
        mode,
        mmsi: pick.vessel.mmsi,
        vessel_name: pick.vessel.name,
        eta_category: pick.etaCategory,
        email: pick.addr,
        vessel_sent_total_before: pick.sentTotalBefore,
        vessel_sent_today_before: pick.sentTodayBefore,
        stats,
        result: sendJson,
      });
    }

    return jsonRes({
      skipped: "max_duplicate_retries",
      mode,
    });
  }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[auto-send:${mode}] error:`, msg);
    return jsonRes({ error: msg }, 500);
  });
});
