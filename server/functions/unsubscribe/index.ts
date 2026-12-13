// Public unsubscribe endpoint — HMAC tokenli
//
// URL formatı: /functions/v1/unsubscribe?e=<base64url(email)>&t=<hmac>
// HMAC = base64url( HMAC-SHA256( UNSUBSCRIBE_SECRET, email_lower ) )
//
// GET  → HTML onay sayfası ("Aboneliğinizi iptal etmek istiyor musunuz?")
// POST → adresi suppression listesine ekler ve teşekkür sayfası gösterir
//
// Tek tıkla iptal için "List-Unsubscribe-Post: List-Unsubscribe=One-Click" header'ı
// gönderildiğinden Gmail/Outlook doğrudan POST atar.

import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function b64urlDecode(s: string): string {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}

function b64urlEncode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return b64urlEncode(sig);
}

function timingSafeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function htmlPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{font-family:-apple-system,Segoe UI,Arial,sans-serif;background:#f6f7f9;margin:0;padding:40px 20px;color:#1f2937;}
  .card{max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;box-shadow:0 1px 3px rgba(0,0,0,.08);}
  h1{font-size:20px;margin:0 0 12px;}
  p{font-size:14px;line-height:1.6;color:#4b5563;}
  .email{font-weight:600;color:#111827;}
  button{margin-top:16px;background:#dc2626;color:#fff;border:0;padding:12px 24px;font-size:14px;font-weight:600;border-radius:8px;cursor:pointer;}
  button:hover{background:#b91c1c;}
  .ok{color:#059669;}
</style></head><body><div class="card">${body}</div></body></html>`;
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const SECRET = Deno.env.get("UNSUBSCRIBE_SECRET") || Deno.env.get("SUPABASE_JWT_SECRET") || SERVICE_KEY;

  if (!SUPABASE_URL || !SERVICE_KEY || !SECRET) {
    return new Response("Server misconfigured", { status: 500 });
  }

  const url = new URL(req.url);
  const eParam = url.searchParams.get("e") || "";
  const tParam = url.searchParams.get("t") || "";

  let email = "";
  try {
    email = b64urlDecode(eParam).toLowerCase().trim();
  } catch {
    return new Response(htmlPage("Invalid link", `<h1>Invalid link</h1><p>The unsubscribe link is malformed.</p>`), {
      status: 400, headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return new Response(htmlPage("Invalid link", `<h1>Invalid link</h1><p>Email address missing or invalid.</p>`), {
      status: 400, headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  const expected = await hmacSha256(SECRET, email);
  if (!timingSafeEq(expected, tParam)) {
    return new Response(htmlPage("Invalid link", `<h1>Invalid link</h1><p>This unsubscribe link is not valid or has been tampered with.</p>`), {
      status: 403, headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  // RFC 8058 one-click POST veya kullanıcı butona bastıysa POST
  if (req.method === "POST") {
    const { error } = await supabase.from("email_suppression").insert({
      email,
      reason: "unsubscribe",
      source: "unsubscribe_link",
      notes: "User clicked unsubscribe link",
    });
    if (error && !String(error.message).includes("duplicate") && error.code !== "23505") {
      console.error("[unsubscribe] insert error:", error);
      return new Response(htmlPage("Error", `<h1>Error</h1><p>Could not process your request. Please contact us at seckin@sbmship.com.</p>`), {
        status: 500, headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    console.log(`[unsubscribe] suppressed: ${email}`);
    return new Response(
      htmlPage(
        "Unsubscribed",
        `<h1 class="ok">✓ You have been unsubscribed</h1>
         <p><span class="email">${email}</span> will not receive further emails from <strong>SB Marine</strong>.</p>
         <p style="margin-top:24px;font-size:12px;color:#9ca3af;">If this was a mistake, contact seckin@sbmship.com.</p>`,
      ),
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...corsHeaders } },
    );
  }

  // GET → onay sayfası
  return new Response(
    htmlPage(
      "Unsubscribe",
      `<h1>Unsubscribe from SB Marine</h1>
       <p>You are about to unsubscribe <span class="email">${email}</span> from all future emails sent by <strong>SB Marine</strong>.</p>
       <form method="POST"><button type="submit">Confirm unsubscribe</button></form>
       <p style="margin-top:24px;font-size:12px;color:#9ca3af;">SB Marine Gemi Tedarik Ve Dış Tic. San. A.Ş. — Tuzla, Istanbul</p>`,
    ),
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...corsHeaders } },
  );
});
