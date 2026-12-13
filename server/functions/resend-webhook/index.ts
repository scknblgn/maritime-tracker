// Resend webhook handler — bounce / complaint / unsubscribe + inbound reply parsing
//
// Resend dashboard'da Webhooks bölümüne ekle:
//   URL: https://cmqaagwanyibvqovlxfp.supabase.co/functions/v1/resend-webhook
//   Events: email.bounced, email.complained, email.delivery_delayed
//
// Ayrıca SBMarine domain ayarlarında "Reply-To" veya inbound parsing varsa
// gelen cevaplar da bu webhook'a düşürülebilir (email.reply event).
//
// Yapılan iş:
//   - bounce / complaint → ilgili adresi suppression listesine ekle
//   - inbound reply'da "unsubscribe", "remove me", "stop", "opt out", "unsub"
//     gibi kelimeler varsa → adresi suppression'a ekle
//   - "we are nvocc", "we are forwarder", "freight forwarder" geçerse
//     → tüm domain'i nvocc_forwarder olarak suppress'e ekle

import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, svix-id, svix-timestamp, svix-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UNSUB_PATTERNS = [
  /\bunsubscribe\b/i,
  /\bunsub\b/i,
  /\bremove me\b/i,
  /\bremove from (your )?list\b/i,
  /\btake me off\b/i,
  /\bopt[\s-]?out\b/i,
  /\bstop (sending|emailing|mailing)\b/i,
  /\bdo not (email|contact|mail)\b/i,
  /\bplease stop\b/i,
];

const NVOCC_PATTERNS = [
  /\bnvocc\b/i,
  /\b(we are|we're) (a )?forwarder\b/i,
  /\bfreight forwarder\b/i,
  /\bnon[-\s]?vessel operating\b/i,
];

function extractEmail(s: unknown): string | null {
  if (!s || typeof s !== "string") return null;
  const m = s.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  return m ? m[0].toLowerCase().trim() : null;
}

function getDomain(email: string): string | null {
  const d = email.split("@")[1];
  return d ? d.toLowerCase().trim() : null;
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response(JSON.stringify({ error: "Missing env" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  console.log("[resend-webhook] event:", payload?.type, "data keys:", Object.keys(payload?.data || {}));

  const type: string = String(payload?.type || "").toLowerCase();
  const data = payload?.data || {};

  const additions: Array<{
    email?: string | null;
    domain?: string | null;
    reason: string;
    source: string;
    notes?: string;
  }> = [];

  // ---- 1. Bounces ----
  if (type === "email.bounced" || type === "email.bounce") {
    const to = Array.isArray(data.to) ? data.to[0] : data.to;
    const addr = extractEmail(to);
    if (addr) {
      additions.push({
        email: addr,
        reason: "bounce",
        source: "resend_webhook",
        notes: data?.bounce?.message || data?.reason || null,
      });
    }
  }

  // ---- 2. Complaints (spam) ----
  else if (type === "email.complained" || type === "email.complaint") {
    const to = Array.isArray(data.to) ? data.to[0] : data.to;
    const addr = extractEmail(to);
    if (addr) {
      additions.push({
        email: addr,
        reason: "complaint",
        source: "resend_webhook",
        notes: "Marked as spam",
      });
    }
  }

  // ---- 3. Inbound reply (gelen cevap) ----
  else if (
    type === "email.replied" ||
    type === "email.reply" ||
    type === "inbound.email" ||
    type === "email.inbound"
  ) {
    const from = data.from || data.sender || data.headers?.from;
    const addr = extractEmail(typeof from === "object" ? from?.email : from);
    const text = String(data.text || data.body || data.subject || data.snippet || "").trim();

    if (addr && text) {
      const isUnsub = UNSUB_PATTERNS.some((p) => p.test(text));
      const isNvocc = NVOCC_PATTERNS.some((p) => p.test(text));

      if (isNvocc) {
        const dom = getDomain(addr);
        if (dom) {
          additions.push({
            domain: dom,
            reason: "nvocc_forwarder",
            source: "resend_webhook",
            notes: `Reply: ${text.slice(0, 200)}`,
          });
        }
        // ayrıca adresi de ekle
        additions.push({
          email: addr,
          reason: "nvocc_forwarder",
          source: "resend_webhook",
          notes: `Reply: ${text.slice(0, 200)}`,
        });
      } else if (isUnsub) {
        additions.push({
          email: addr,
          reason: "unsubscribe",
          source: "resend_webhook",
          notes: `Reply: ${text.slice(0, 200)}`,
        });
      }
    }
  }

  // ---- DB'ye yaz ----
  let inserted = 0;
  for (const row of additions) {
    const { error } = await supabase
      .from("email_suppression")
      .insert(row);
    if (error) {
      // unique conflict ignore
      if (!String(error.message).includes("duplicate") && error.code !== "23505") {
        console.warn("[resend-webhook] insert error:", error.message, "row:", row);
      }
    } else {
      inserted++;
      console.log("[resend-webhook] suppressed:", row);
    }
  }

  return new Response(
    JSON.stringify({ ok: true, type, additions: additions.length, inserted }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
