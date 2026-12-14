// Resend ile firma tanıtım/teklif maili gönderir.
// Şablon: web/src/lib/outreachTemplate.ts (frontend ile aynı dosya)
// Aynı (mmsi + recipient_email) çiftine bir daha gönderim engellenir (DB unique index).

import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import { OUTREACH_BRAND, buildOutreachEmail } from "../../shared/outreachTemplate.ts";
import { isIgnoredEmailDomain } from "../../lib/website-crawler.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function b64urlEncodeStr(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlEncode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function makeUnsubUrl(supabaseUrl: string, secret: string, email: string): Promise<string> {
  const e = email.toLowerCase().trim();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(e));
  const t = b64urlEncode(sig);
  const eEnc = b64urlEncodeStr(e);
  return `${supabaseUrl}/functions/v1/unsubscribe?e=${eEnc}&t=${t}`;
}

interface SendItem {
  mmsi: string;
  imo?: string | null;
  vessel_name?: string | null;
  recipient_email: string;
  recipient_company?: string | null;
  recipient_first_name?: string | null;
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");

  if (!SUPABASE_URL || !SERVICE_KEY) {
    return new Response(JSON.stringify({ error: "Missing Supabase env" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (!RESEND_API_KEY) {
    return new Response(JSON.stringify({ error: "RESEND_API_KEY is not configured" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let body: { sends?: SendItem[]; test_only?: boolean };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const testOnly = body.test_only === true;
  const sends = Array.isArray(body.sends) ? body.sends : [];
  if (sends.length === 0) {
    return new Response(JSON.stringify({ error: "sends array is empty" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (testOnly && sends.length !== 1) {
    return new Response(JSON.stringify({ error: "test_only requires exactly 1 item" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (sends.length > 50) {
    return new Response(JSON.stringify({ error: "max 50 sends per call" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data: suppressionRows, error: supErr } = await supabase
    .from("email_suppression")
    .select("email, domain");
  if (supErr) {
    return new Response(JSON.stringify({ error: `Suppression listesi okunamadı: ${supErr.message}` }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const blockedEmails = new Set<string>();
  const blockedDomains = new Set<string>();
  for (const row of suppressionRows ?? []) {
    if (row.email) blockedEmails.add(String(row.email).toLowerCase().trim());
    if (row.domain) blockedDomains.add(String(row.domain).toLowerCase().trim());
  }

  const results: Array<{ mmsi: string; email: string; status: string; error?: string; resend_message_id?: string }> = [];

  for (const item of sends) {
    const email = String(item.recipient_email || "").trim().toLowerCase();
    const mmsi = String(item.mmsi || "").trim() || (testOnly ? "TEST-PREVIEW" : "");

    if (!email || !mmsi || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      results.push({ mmsi, email, status: "skipped", error: "invalid mmsi or email" });
      continue;
    }

    if (isIgnoredEmailDomain(email)) {
      results.push({ mmsi, email, status: "skipped", error: "ignored domain" });
      continue;
    }

    const domain = email.split("@")[1]?.toLowerCase() ?? "";
    if (!testOnly && (blockedEmails.has(email) || (domain && blockedDomains.has(domain)))) {
      results.push({ mmsi, email, status: "suppressed", error: "suppression list" });
      continue;
    }

    if (!testOnly) {
      const { data: existing } = await supabase
        .from("email_outreach_log")
        .select("id")
        .eq("mmsi", mmsi)
        .ilike("recipient_email", email)
        .eq("status", "sent")
        .maybeSingle();

      if (existing) {
        results.push({ mmsi, email, status: "duplicate" });
        continue;
      }
    }

    const unsubSecret = Deno.env.get("UNSUBSCRIBE_SECRET") || Deno.env.get("SUPABASE_JWT_SECRET") || SERVICE_KEY;
    const unsubscribe_url = await makeUnsubUrl(Deno.env.get("PUBLIC_URL") || SUPABASE_URL, unsubSecret, email);

    const { subject, text, html } = buildOutreachEmail({
      vessel_name: item.vessel_name,
      imo: item.imo,
      recipient_company: item.recipient_company,
      recipient_first_name: item.recipient_first_name,
      unsubscribe_url,
    });

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: `${OUTREACH_BRAND.fromName} <${OUTREACH_BRAND.fromEmail}>`,
          to: [email],
          reply_to: OUTREACH_BRAND.replyTo,
          subject,
          html,
          text,
          headers: {
            "List-Unsubscribe": `<${unsubscribe_url}>, <mailto:${OUTREACH_BRAND.fromEmail}?subject=unsubscribe>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      });

      const json = await res.json().catch(() => ({}));

      if (!res.ok) {
        const errMsg = (json?.message || json?.error || `HTTP ${res.status}`) as string;
        if (!testOnly) {
          await supabase.from("email_outreach_log").insert({
            mmsi,
            imo: item.imo || null,
            vessel_name: item.vessel_name || null,
            recipient_email: email,
            recipient_company: item.recipient_company || null,
            status: "failed",
            error_message: errMsg,
          });
        }
        results.push({ mmsi, email, status: "failed", error: errMsg });
        console.error(`[send-outreach] ${mmsi} ${email} failed:`, errMsg);
        continue;
      }

      const messageId: string | undefined = json?.id;

      if (!testOnly) {
        await supabase.from("email_outreach_log").insert({
          mmsi,
          imo: item.imo || null,
          vessel_name: item.vessel_name || null,
          recipient_email: email,
          recipient_company: item.recipient_company || null,
          status: "sent",
          resend_message_id: messageId || null,
        });
      }

      results.push({ mmsi, email, status: "sent", ...(messageId ? { resend_message_id: messageId } : {}) });
      console.log(`[send-outreach] ${testOnly ? "TEST " : ""}${mmsi} ${email} sent (id=${messageId})`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!testOnly) {
        await supabase.from("email_outreach_log").insert({
          mmsi,
          imo: item.imo || null,
          vessel_name: item.vessel_name || null,
          recipient_email: email,
          recipient_company: item.recipient_company || null,
          status: "failed",
          error_message: msg,
        });
      }
      results.push({ mmsi, email, status: "failed", error: msg });
      console.error(`[send-outreach] ${mmsi} ${email} exception:`, msg);
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  return new Response(JSON.stringify({ processed: results.length, ...(testOnly ? { test_only: true } : {}), results }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
