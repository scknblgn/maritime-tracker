// Doğrudan firma web sitesi tarayıcısı ve DNS MX doğrulayıcı.
// Amaç: Google Arama kotasını harcamadan, bulunan resmi şirket sitesindeki
// kamuya açık iletişim / satın alma / teknik sayfalarından kurumsal e-postaları ve WhatsApp hatlarını okumak.

import { normalizeWhatsappNumber } from "../shared/whatsapp.ts";

export interface CompanyEmail {
  value: string;
  source?: string;
  type: string;
  company: string;
  verified_mx?: boolean;
}

export type MailboxType = "Satın alma" | "Teknik" | "Operasyon" | "Genel iletişim";

export const CONTACT_TYPE_ORDER: MailboxType[] = [
  "Satın alma",
  "Teknik",
  "Operasyon",
  "Genel iletişim",
];

export const FREE_WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "zoho.com",
  "gmx.com",
  "qq.com",
  "163.com",
  "126.com",
]);

const BLOCKED_DIRECTORY_HOSTS = new Set([
  "marinetraffic.com",
  "vesselfinder.com",
  "equasis.org",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "wikipedia.org",
  "wikidata.org",
  "bloomberg.com",
  "dnb.com",
  "zoominfo.com",
  "opencorporates.com",
  "magicport.ai",
  "balticshipping.com",
  "shipnext.com",
  "myshiptracking.com",
  "fleetmon.com",
  "vesseltracker.com",
  "imo.org",
  "emsa.europa.eu",
  "google.com",
  "bing.com",
  "duckduckgo.com",
  "duck.com",
  "outerknown.com",
]);

const JUNK_EMAIL_DOMAINS = new Set([
  "duckduckgo.com",
  "duck.com",
  "outerknown.com",
]);

const IGNORED_EMAIL_HOSTS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "sentry.io",
  "ingest.sentry.io",
  "wixpress.com",
  "wix.com",
  "wordpress.org",
  "wordpress.com",
  "cloudflare.com",
  "googleapis.com",
  "gstatic.com",
  "w3.org",
  "schema.org",
  "jquery.com",
  "fontawesome.com",
  "squarespace.com",
  "shopify.com",
  "godaddy.com",
  ...JUNK_EMAIL_DOMAINS,
]);

export function isIgnoredEmailDomain(address: string): boolean {
  const host = extractDomain(address) ?? address.split("@")[1]?.toLowerCase()?.replace(/^www\./, "") ?? "";
  if (!host) return true;
  if (JUNK_EMAIL_DOMAINS.has(host)) return true;
  for (const junk of JUNK_EMAIL_DOMAINS) {
    if (host.endsWith(`.${junk}`)) return true;
  }
  return false;
}

export function isBlockedDirectoryHost(host: string): boolean {
  const clean = host.toLowerCase().replace(/^www\./, "").trim();
  if (!clean) return true;
  for (const blocked of BLOCKED_DIRECTORY_HOSTS) {
    if (clean === blocked || clean.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

export function isPublicHostname(host: string): boolean {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, "").trim();
  if (!clean) return false;
  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    clean.endsWith(".arpa")
  ) {
    return false;
  }
  // IPv4 veya IPv6 literal adreslerine izin verme (SSRF koruması)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean) || clean.includes(":")) {
    return false;
  }
  if (!clean.includes(".")) return false;
  return true;
}

export function normalizeWebsiteUrl(raw: string, allowLocalTest = false): string | null {
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && (!allowLocalTest || parsed.protocol !== "http:")) {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!allowLocalTest && (!isPublicHostname(host) || isBlockedDirectoryHost(host))) {
      return null;
    }
    if (allowLocalTest && isBlockedDirectoryHost(host)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function extractDomain(urlOrEmail: string): string | null {
  const s = urlOrEmail.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("@") && !s.includes("://")) {
    const part = s.split("@")[1]?.replace(/^www\./, "").trim();
    return part && part.includes(".") ? part : null;
  }
  try {
    const normalized = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    const host = new URL(normalized).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    return null;
  }
}

export function isRelevantMailbox(address: string): boolean {
  const local = address.split("@")[0]?.toLowerCase() ?? "";
  if (!local) return false;
  return !/^(?:ir|hr|dpa|pr|legal|notices|privacy|gdpr|kvkk|sales|marketing|press|media|accounting|accounts|finance|billing|invoice|support|abuse|postmaster|hostmaster|mailer-daemon|bounce|security|crew|crewing|manning|seafarer|broker|claim|claims|insurance|pandi|job|jobs|cv)(?:[._+-]|$)|(?:investor|recruit|career|crewing|charter|marinehr|accounts|arabuluculuk|telsizruhsat|webmaster|noreply|no-reply|donotreply|do-not-reply|seafarer)/i
    .test(local);
}

const SHARED_MAILBOX_KEYWORDS =
  /(?:purchas|procure|supply|spare|store|satinalma|satin|tedarik|vendor|supplier|buyer|chandler|tech|teknik|superintendent|fleet|eng|maint|marine|hseq|ism|safety|repair|drydock|ops|oper|dispatch|agency|port|mgmt|management|info|office|contact|iletisim|general|mail|enquiry|enquiries|inquiry|hello|shipping|maritime|company|turkey|istanbul|izmir|mersin|commercial|bunker|service|admin|desk|team|vessel|ship)/i;

const DEPARTMENT_CONTEXT_KEYWORDS =
  /(?:purchas|procure|supply|spare|sat[ıi]n\s*alma|tedarik|technical|teknik|operation|operasyon|fleet|filo|contact|ileti[şs]im|general|genel|office|ofis|merkez)/i;

export function isLikelySharedMailbox(address: string, contextText = ""): boolean {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return false;
  if (!isRelevantMailbox(address)) return false;
  const local = address.split("@")[0].toLowerCase();
  if (SHARED_MAILBOX_KEYWORDS.test(local)) return true;

  // Ad.soyad / a.soyad / ad_soyad kalıplarını kişisel veri (KVKK/GDPR) nedeniyle her zaman ele
  if (/^[a-z]{1,20}[._-][a-z]{2,24}$/i.test(local)) {
    return false;
  }
  return DEPARTMENT_CONTEXT_KEYWORDS.test(contextText);
}

function matchDeptPattern(text: string): MailboxType | null {
  if (
    /(?:purchas|procure|supply|spare|store|sat[ıi]nalma|sat[ıi]n\s*alma|tedarik|vendor|supplier|buyer|chandler)/i
      .test(text)
  ) {
    return "Satın alma";
  }
  if (/(?:tech|teknik|superintendent|fleet|eng|maint|marine|hseq|ism|safety|repair|drydock)/i.test(text)) {
    return "Teknik";
  }
  if (/(?:ops|oper|dispatch|agency|port|vessel|shipmgmt|management)/i.test(text)) {
    return "Operasyon";
  }
  return null;
}

export function classifyMailboxType(address: string, contextText = ""): MailboxType {
  const local = address.split("@")[0]?.toLowerCase() ?? "";
  return matchDeptPattern(local) ?? matchDeptPattern(contextText) ?? "Genel iletişim";
}

const GENERIC_COMPANY_WORDS = new Set([
  "ship", "shipping", "marine", "maritime", "navigation", "limited", "ltd",
  "company", "corp", "corporation", "inc", "llc", "global", "international",
  "group", "trading", "investments", "holdings", "services", "logistics",
  "transport", "management", "denizcilik", "gemi", "isletmeciligi", "sanayi",
  "ticaret", "anonim", "sirketi", "sti",
]);

const WEBMAIL_MARITIME_WORDS =
  /(?:management|mgmt|shipping|maritime|marine|purchas|procure|technical|teknik|ops|oper|supply|agency|fleet|denizcilik|satinalma|superintendent)/i;

export function isAcceptableCompanyWebmail(email: string, companyName: string): boolean {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
  const domain = extractDomain(clean);
  if (!domain || !FREE_WEBMAIL_DOMAINS.has(domain)) return false;
  if (!isRelevantMailbox(clean)) return false;

  const local = clean.split("@")[0].toLowerCase();
  const localAlpha = local.replace(/[^a-z0-9]/g, "");

  // Açık ad.soyad@ kişisel kalıbını içinde kurumsal/denizcilik kelimesi yoksa reddet
  if (/^[a-z]{1,20}[._-][a-z]{2,24}$/i.test(local) && !WEBMAIL_MARITIME_WORDS.test(local)) {
    return false;
  }

  const foldedWords = companyName
    .replace(/İ/g, "I")
    .replace(/ı/g, "I")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const joinedTwo = foldedWords.length >= 2 ? `${foldedWords[0]}${foldedWords[1]}` : "";
  if (joinedTwo.length >= 5 && localAlpha.includes(joinedTwo)) return true;

  for (const w of foldedWords) {
    if (w.length >= 4 && !GENERIC_COMPANY_WORDS.has(w) && localAlpha.includes(w)) {
      return true;
    }
  }

  return WEBMAIL_MARITIME_WORDS.test(local);
}

export function decodeCfEmail(hex: string): string | null {
  const clean = hex.trim();
  if (clean.length < 4 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return null;
  }
  const key = parseInt(clean.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < clean.length; i += 2) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16) ^ key);
  }
  const email = out.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isCleanCandidateEmail(email: string): boolean {
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{3,253}\.[a-z]{2,12}$/i.test(email)) return false;
  if (/\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|pdf|avif|mp4)$/i.test(email)) return false;
  const host = email.split("@")[1]?.toLowerCase() ?? "";
  if (IGNORED_EMAIL_HOSTS.has(host)) return false;
  for (const ignored of IGNORED_EMAIL_HOSTS) {
    if (host.endsWith(`.${ignored}`)) return false;
  }
  return true;
}

export interface ExtractedPageEmail {
  value: string;
  pageUrl: string;
  context: string;
  fromMailto: boolean;
}

export function extractEmailsFromHtml(html: string, pageUrl: string): ExtractedPageEmail[] {
  const found = new Map<string, ExtractedPageEmail>();
  const add = (rawEmail: string, indexInHtml: number, fromMailto: boolean, sourceText = html) => {
    const email = rawEmail.trim().toLowerCase();
    if (!isCleanCandidateEmail(email)) return;
    const sliceStart = Math.max(0, indexInHtml - 60);
    const sliceEnd = Math.min(sourceText.length, indexInHtml + 60);
    const context = stripTags(sourceText.slice(sliceStart, sliceEnd)).slice(0, 100);
    const existing = found.get(email);
    if (!existing) {
      found.set(email, { value: email, pageUrl, context, fromMailto });
    } else if (fromMailto && !existing.fromMailto) {
      existing.fromMailto = true;
    }
  };

  // 1) mailto: bağlantıları
  for (const m of html.matchAll(/href\s*=\s*["']mailto:([^"'?#>\s]+)(?:\?[^"']*)?["']/gi)) {
    try {
      const decoded = decodeHtmlEntities(decodeURIComponent(m[1]));
      add(decoded, m.index ?? 0, true);
    } catch {
      add(decodeHtmlEntities(m[1]), m.index ?? 0, true);
    }
  }

  // 2) Cloudflare data-cfemail korumalı adresler
  for (const m of html.matchAll(/data-cfemail\s*=\s*["']([0-9a-fA-F]+)["']/gi)) {
    const decoded = decodeCfEmail(m[1]);
    if (decoded) add(decoded, m.index ?? 0, true);
  }

  // 3) Düz metin + [at] / (at) gizlenmiş adresler
  const plainText = stripTags(html);
  const deobfuscated = plainText
    .replace(/\s*(?:\[at\]|\(at\)|\{at\}|\s+at\s+)\s*/gi, "@")
    .replace(/\s*(?:\[dot\]|\(dot\)|\{dot\})\s*/gi, ".");

  for (const m of deobfuscated.matchAll(/\b([a-z0-9._%+-]{1,64}@[a-z0-9.-]{3,253}\.[a-z]{2,12})\b/gi)) {
    add(m[1], m.index ?? 0, false, deobfuscated);
  }

  return [...found.values()];
}

export function extractWhatsappFromHtml(html: string): string | null {
  if (!html) return null;

  // 1) Açık WhatsApp bağlantıları (wa.me / api.whatsapp.com / web.whatsapp.com / whatsapp://)
  for (
    const m of html.matchAll(
      /(?:https?:\/\/(?:wa\.me|(?:api|web)\.whatsapp\.com\/send)|whatsapp:\/\/send)[^"'<>\s]*/gi,
    )
  ) {
    const cleanUrl = decodeHtmlEntities(m[0]);
    const num = normalizeWhatsappNumber(cleanUrl, { fromWhatsappUrl: true });
    if (num) return num;
  }

  // 2) Sayfa metninde "WhatsApp" kelimesinin hemen yanında yer alan uluslararası numaralar
  const plainText = stripTags(html);
  for (
    const m of plainText.matchAll(
      /(?:whats\s*app(?:\s*(?:no|num|number|line|chat|busines+))?[:\s|/-]{0,12}(\+?\(?\d[\d\s().-]{7,18}\d))|(?:(\+\d[\d\s().-]{7,18}\d)\s*[\(\[-]{0,3}\s*whats\s*app)/gi,
    )
  ) {
    const rawCandidate = m[1] || m[2];
    const num = normalizeWhatsappNumber(rawCandidate);
    if (num) return num;
  }

  return null;
}

export type DnsResolver = (domain: string, recordType: "MX" | "A") => Promise<unknown[]>;

const mxCache = new Map<string, { expires: number; valid: boolean | undefined }>();

export async function hasValidMx(
  domain: string,
  resolver?: DnsResolver,
): Promise<boolean | undefined> {
  const clean = domain.trim().toLowerCase().replace(/^www\./, "");
  if (!clean) return false;
  const now = Date.now();
  if (!resolver) {
    const cached = mxCache.get(clean);
    if (cached && cached.expires > now) return cached.valid;
  }

  const resolve: DnsResolver = resolver ??
    ((d, type) => Deno.resolveDns(d, type) as Promise<unknown[]>);

  let result: boolean | undefined;
  try {
    const mx = await resolve(clean, "MX");
    if (Array.isArray(mx) && mx.length > 0) {
      result = true;
    } else {
      const a = await resolve(clean, "A").catch(() => []);
      result = Array.isArray(a) && a.length > 0;
    }
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) {
      try {
        const a = await resolve(clean, "A");
        result = Array.isArray(a) && a.length > 0;
      } catch (aErr) {
        result = aErr instanceof Deno.errors.NotFound ? false : undefined;
      }
    } else {
      result = undefined;
    }
  }

  if (!resolver) {
    if (mxCache.size >= 1000) mxCache.delete(mxCache.keys().next().value!);
    mxCache.set(clean, { expires: now + 24 * 3600_000, valid: result });
  }
  return result;
}

const LINK_SCORE_RULES: Array<[RegExp, number]> = [
  [/purchas|procure|supply|vendor|supplier|sat[ıi]n|tedarik/i, 10],
  [/contact|iletisim|ileti%C5%9Fim|reach/i, 8],
  [/technical|teknik|fleet|filo|superintendent/i, 7],
  [/operation|operasyon|management|office|about|hakkimizda|hakkımızda/i, 4],
];

function extractCandidateLinks(html: string, baseOrigin: string, baseHost: string): string[] {
  const scored = new Map<string, number>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].trim();
    if (!href || /^(?:mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, baseOrigin);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== baseHost) continue;
    if (/\.(?:pdf|jpg|jpeg|png|gif|svg|zip|doc|docx|xls|xlsx|mp4)$/i.test(url.pathname)) continue;
    const normalized = `${url.origin}${url.pathname}${url.search}`;
    if (normalized === baseOrigin || normalized === `${baseOrigin}/`) continue;

    const anchorText = stripTags(m[2]);
    const haystack = `${url.pathname} ${anchorText}`;
    let score = 0;
    for (const [pattern, points] of LINK_SCORE_RULES) {
      if (pattern.test(haystack)) score += points;
    }
    if (score > 0) {
      scored.set(normalized, Math.max(scored.get(normalized) ?? 0, score));
    }
  }

  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([u]) => u);
}

async function fetchHtmlLimited(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = 7000,
): Promise<{ url: string; html: string } | null> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": "MaritimeTrackerBot/1.0 (+https://tracker.sbmship.com)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const ctype = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (ctype && !ctype.includes("text/html") && !ctype.includes("application/xhtml")) {
      await res.body?.cancel();
      return null;
    }
    const text = await res.text();
    return { url: res.url || url, html: text.slice(0, 512 * 1024) };
  } catch {
    return null;
  }
}

export interface CrawlOptions {
  fetchImpl?: typeof fetch;
  dnsResolver?: DnsResolver;
  allowLocalTest?: boolean;
  maxPages?: number;
  budgetMs?: number;
}

export async function crawlCompanyWebsiteDetails(
  websiteUrl: string,
  companyName: string,
  options: CrawlOptions = {},
): Promise<{ emails: CompanyEmail[]; whatsapp: string | null }> {
  const allowLocalTest = options.allowLocalTest ?? false;
  const origin = normalizeWebsiteUrl(websiteUrl, allowLocalTest);
  if (!origin) return { emails: [], whatsapp: null };

  const fetchImpl = options.fetchImpl ?? fetch;
  const maxPages = options.maxPages ?? 6;
  const deadline = Date.now() + (options.budgetMs ?? 15_000);
  const siteDomain = extractDomain(origin);
  if (!siteDomain) return { emails: [], whatsapp: null };

  const visited = new Set<string>();
  const collected: ExtractedPageEmail[] = [];
  let foundWhatsapp: string | null = null;

  const home = await fetchHtmlLimited(origin, fetchImpl);
  if (!home) return { emails: [], whatsapp: null };
  visited.add(origin);
  visited.add(home.url);
  collected.push(...extractEmailsFromHtml(home.html, home.url));
  foundWhatsapp = extractWhatsappFromHtml(home.html);

  const discoveredLinks = extractCandidateLinks(home.html, origin, siteDomain);
  const fallbackPaths = ["/contact", "/contact-us", "/iletisim", "/about", "/purchasing", "/technical"];
  const queue: string[] = [...discoveredLinks];
  if (discoveredLinks.length < 2) {
    for (const path of fallbackPaths) {
      queue.push(`${origin}${path}`);
    }
  }

  let pagesFetched = 1;
  for (const nextUrl of queue) {
    if (pagesFetched >= maxPages || Date.now() >= deadline) break;
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);

    const page = await fetchHtmlLimited(nextUrl, fetchImpl, Math.min(7000, Math.max(1500, deadline - Date.now())));
    pagesFetched++;
    if (!page) continue;
    collected.push(...extractEmailsFromHtml(page.html, page.url));
    if (!foundWhatsapp) {
      foundWhatsapp = extractWhatsappFromHtml(page.html);
    }

    // Satın alma/Teknik e-posta ve WhatsApp bulunduysa erken dur
    const hasHighValue = collected.some((e) => {
      if (!isLikelySharedMailbox(e.value, e.context)) return false;
      const type = classifyMailboxType(e.value, e.context);
      return type === "Satın alma" || type === "Teknik";
    });
    if (hasHighValue && foundWhatsapp && pagesFetched >= 2) break;
  }

  // Kurumsal domain adresi var mı kontrol et (varsa webmail yedekleri elenir)
  const hasCorporateEmail = collected.some((e) => {
    const d = extractDomain(e.value);
    return d && !FREE_WEBMAIL_DOMAINS.has(d) && isLikelySharedMailbox(e.value, e.context);
  });

  const deduped = new Map<string, CompanyEmail & { _score: number }>();
  for (const item of collected) {
    if (!isLikelySharedMailbox(item.value, item.context)) continue;
    const emailDomain = extractDomain(item.value);
    if (!emailDomain) continue;

    if (FREE_WEBMAIL_DOMAINS.has(emailDomain)) {
      // Ücretsiz webmail: sadece kendi sitesinde mailto: ise ve kurumsal domain adresi yoksa al
      if (!item.fromMailto || hasCorporateEmail) continue;
    }

    const mxValid = await hasValidMx(emailDomain, options.dnsResolver);
    if (mxValid === false) continue;

    const type = classifyMailboxType(item.value, item.context);
    const matchesSiteDomain = emailDomain === siteDomain || emailDomain.endsWith(`.${siteDomain}`) ||
      siteDomain.endsWith(`.${emailDomain}`);
    const score =
      (CONTACT_TYPE_ORDER.length - CONTACT_TYPE_ORDER.indexOf(type)) * 10 +
      (matchesSiteDomain ? 5 : 0) +
      (item.fromMailto ? 2 : 0);

    const existing = deduped.get(item.value);
    if (!existing || score > existing._score) {
      deduped.set(item.value, {
        value: item.value,
        source: item.pageUrl,
        type,
        company: companyName,
        ...(mxValid === true ? { verified_mx: true } : {}),
        _score: score,
      });
    }
  }

  return {
    emails: [...deduped.values()]
      .sort((a, b) => b._score - a._score)
      .slice(0, 4)
      .map(({ _score: _, ...rest }) => rest),
    whatsapp: foundWhatsapp,
  };
}

export async function crawlCompanyWebsite(
  websiteUrl: string,
  companyName: string,
  options: CrawlOptions = {},
): Promise<CompanyEmail[]> {
  const { emails } = await crawlCompanyWebsiteDetails(websiteUrl, companyName, options);
  return emails;
}
