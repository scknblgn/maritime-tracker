// Siteye giriş: tek bir parola ve imzalı, HttpOnly bir çerez.
// Caddy her istekte /auth/check'e sorar; geçerli çerez yoksa giriş sayfasına yönlendirilir.
// İlk kurulumda parola yoktur: sunucu loglarına yazılan tek seferlik "kurulum kodu"
// ile parola belirlenir.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { hmac, safeEqual } from "./jwt.ts";
import { getSetting, hashPassword, saveSetting, verifyPassword } from "./settings.ts";

const COOKIE = "mt_session";
const SESSION_DAYS = 30;
const PW_KEY = "app_password_hash";
const MIN_PW = 10;

// Kurulum kodu: sunucu her açıldığında yeniden üretilir, parola belirlenince geçersiz olur
const setupCode = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 10).toString()).join("");

export function logSetupCodeIfNeeded() {
  if (!getSetting(PW_KEY)) {
    console.log(`[auth] Henüz giriş parolası yok. İlk kurulum kodu: ${setupCode}`);
  }
}

function secret(): string {
  const s = Deno.env.get("AUTH_SECRET");
  if (!s || s.length < 32) throw new Error("AUTH_SECRET en az 32 karakter olmalı");
  return s;
}

async function makeToken(): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  // Parola değişince eski oturumlar geçersiz olsun diye parola özetinin bir parçası imzaya katılır
  const payload = `v1.${exp}`;
  return `${payload}.${await hmac(secret() + (getSetting(PW_KEY) ?? ""), payload)}`;
}

export async function isLoggedIn(req: Request): Promise<boolean> {
  const token = readCookie(req, COOKIE);
  if (!token || !getSetting(PW_KEY)) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = await hmac(secret() + (getSetting(PW_KEY) ?? ""), `${parts[0]}.${parts[1]}`);
  return safeEqual(expected, parts[2]);
}

function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

function safeNext(next: string | null): string {
  // Sadece site içi yollara yönlendir (açık yönlendirme açığı olmasın)
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/auth/")) return "/";
  return next;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} — SB Marine Gemi Takip</title>
<style>
body{font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;background:#091523;margin:0;padding:40px 16px;color:#ecf6ff}
.card{overflow-wrap:anywhere;background:#102134;border:1px solid #244057;padding:clamp(18px,5vw,32px);border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.08);max-width:560px;margin:0 auto 20px}
.narrow{max-width:340px;margin-top:10vh}
h1{font-size:25px;margin:0 0 4px}h2{font-size:15px;margin:0 0 12px}p{font-size:13px;color:#abc0d2;margin:0 0 16px}
label{display:block;font-size:13px;font-weight:600;margin:14px 0 4px}
small{display:block;font-size:12px;color:#abc0d2;font-weight:400;margin-top:2px}
input[type=password],input[type=text]{width:100%;box-sizing:border-box;padding:12px;background:#091827;color:white;border:1px solid #355369;border-radius:8px;font-size:14px}
button{margin-top:16px;padding:10px 16px;border:0;border-radius:8px;background:#45e3cc;color:#071d31;font-size:14px;font-weight:600;cursor:pointer}
.full{width:100%}.err{color:#ff9989;font-size:13px;margin:10px 0 0}.ok{color:#45e3cc;font-size:13px;margin:0 0 10px}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;margin-left:6px;font-weight:600}
.on{background:#dcfce7;color:#166534}.off{background:#24384c;color:#abc0d2}
a{color:#45e3cc}input{accent-color:#45e3cc;font-size:16px!important}pre{overflow-wrap:anywhere}.card:first-child:before{content:"SB Marine";display:block;font-weight:750;color:#45e3cc;margin-bottom:20px}
</style></head><body>${body}</body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function loginPage(error = "", next = "/"): Response {
  const firstRun = !getSetting(PW_KEY);
  const body = firstRun
    ? `<form class="card narrow" method="POST" action="/auth/setup">
<h1>İlk kurulum</h1><p>Sunucu loglarındaki 6 haneli kurulum kodunu ve kendi belirleyeceğiniz parolayı girin.</p>
<label>Kurulum kodu<input type="text" name="code" inputmode="numeric" required autocomplete="one-time-code"></label>
<label>Yeni parola <small>En az ${MIN_PW} karakter</small><input type="password" name="password" required minlength="${MIN_PW}" autocomplete="new-password"></label>
<label>Yeni parola (tekrar)<input type="password" name="password2" required minlength="${MIN_PW}" autocomplete="new-password"></label>
<button class="full" type="submit">Parolayı kaydet</button>
${error ? `<p class="err">${esc(error)}</p>` : ""}</form>`
    : `<form class="card narrow" method="POST" action="/auth/login">
<h1>SB Marine Gemi Takip</h1><p>Devam etmek için parolayı girin.</p>
<input type="hidden" name="next" value="${esc(next)}">
<input type="password" name="password" placeholder="Parola" autofocus required autocomplete="current-password">
<button class="full" type="submit">Giriş</button>
${error ? `<p class="err">${esc(error)}</p>` : ""}</form>`;
  return page(firstRun ? "İlk kurulum" : "Giriş", body, error ? 401 : 200);
}

let failedAttempts = 0;
async function slowDown() {
  await new Promise((r) => setTimeout(r, Math.min(500 + failedAttempts * 500, 5000)));
}

function sessionCookie(token: string) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

// Başka sitelerden gönderilen formları reddet
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function handleAuth(req: Request, url: URL, db: SupabaseClient): Promise<Response | null> {
  if (url.pathname === "/auth/check") {
    if (await isLoggedIn(req)) return new Response(null, { status: 204 });
    // Caddy, forward_auth'ta orijinal isteği X-Forwarded-Uri / X-Forwarded-Method ile iletir
    const uri = req.headers.get("x-forwarded-uri") || "/";
    const method = req.headers.get("x-forwarded-method") || "GET";
    const accept = req.headers.get("accept") || "";
    if (method === "GET" && accept.includes("text/html")) {
      return new Response(null, { status: 302, headers: { Location: `/auth/login?next=${encodeURIComponent(uri)}` } });
    }
    return Response.json({ error: "Oturum gerekli" }, { status: 401 });
  }

  if (url.pathname === "/auth/login" && req.method === "GET") {
    return loginPage("", safeNext(url.searchParams.get("next")));
  }

  if (req.method === "POST" && !sameOrigin(req)) return new Response("Forbidden", { status: 403 });

  if (url.pathname === "/auth/setup" && req.method === "POST") {
    if (getSetting(PW_KEY)) return new Response(null, { status: 303, headers: { Location: "/auth/login" } });
    const form = await req.formData().catch(() => null);
    const code = String(form?.get("code") ?? "").trim();
    const pw = String(form?.get("password") ?? "");
    const pw2 = String(form?.get("password2") ?? "");
    await slowDown();
    if (!safeEqual(code, setupCode)) {
      failedAttempts++;
      return loginPage("Kurulum kodu hatalı.");
    }
    if (pw.length < MIN_PW) return loginPage(`Parola en az ${MIN_PW} karakter olmalı.`);
    if (pw !== pw2) return loginPage("Parolalar aynı değil.");
    await saveSetting(db, PW_KEY, await hashPassword(pw));
    failedAttempts = 0;
    console.log("[auth] giriş parolası belirlendi");
    return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": sessionCookie(await makeToken()) } });
  }

  if (url.pathname === "/auth/login" && req.method === "POST") {
    const form = await req.formData().catch(() => null);
    const password = String(form?.get("password") ?? "");
    const next = safeNext(String(form?.get("next") ?? "/"));
    await slowDown();
    if (!(await verifyPassword(password, getSetting(PW_KEY)))) {
      failedAttempts++;
      console.warn(`[auth] hatalı parola denemesi (${failedAttempts})`);
      return loginPage("Parola hatalı.", next);
    }
    failedAttempts = 0;
    return new Response(null, { status: 303, headers: { Location: next, "Set-Cookie": sessionCookie(await makeToken()) } });
  }

  if (url.pathname === "/auth/logout") {
    return new Response(null, {
      status: 303,
      headers: { Location: "/auth/login", "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` },
    });
  }

  return null;
}

// Ayar sayfasından parola değiştirme
export async function changePassword(db: SupabaseClient, current: string, next: string, next2: string): Promise<string | null> {
  if (!(await verifyPassword(current, getSetting(PW_KEY)))) return "Mevcut parola hatalı.";
  if (next.length < MIN_PW) return `Yeni parola en az ${MIN_PW} karakter olmalı.`;
  if (next !== next2) return "Yeni parolalar aynı değil.";
  await saveSetting(db, PW_KEY, await hashPassword(next));
  return null;
}

export async function freshSessionCookie() {
  return sessionCookie(await makeToken());
}
