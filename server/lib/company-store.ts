// Kalıcı firma hafızası (public.companies):
// Bir firmanın web sitesi ve e-postaları bir kez bulunduğunda kaydedilir;
// aynı firmanın başka bir gemisi geldiğinde dış API harcamadan doğrudan kullanılır.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import {
  classifyMailboxType,
  type CompanyEmail,
  CONTACT_TYPE_ORDER,
  extractDomain,
  FREE_WEBMAIL_DOMAINS,
  isBlockedDirectoryHost,
  isRelevantMailbox,
  type MailboxType,
  normalizeWebsiteUrl,
} from "./website-crawler.ts";

export { extractDomain, isBlockedDirectoryHost, normalizeWebsiteUrl, type CompanyEmail };

const LEGAL_SUFFIXES = [
  "ANONIM SIRKETI",
  "INCORPORATED",
  "CORPORATION",
  "LIMITED",
  "COMPANY",
  "LTD STI",
  "SAN TIC",
  "S P A",
  "S R L",
  "GMBH",
  "CORP",
  "MBH",
  "LLC",
  "LLP",
  "LTD",
  "INC",
  "PLC",
  "PTE",
  "PTY",
  "SPA",
  "SRL",
  "STI",
  "TIC",
  "SAN",
  "S A",
  "A S",
  "SA",
  "AS",
  "NV",
  "BV",
  "AG",
  "KG",
  "CO",
  "LP",
  "VE",
];

const MARITIME_COUNTRY_CODES = new Set([
  "MAI", "MHL", "PAN", "LIB", "LBR", "SEY", "SYC", "BVI", "VGB", "CYM", "BHS",
  "VCT", "KNA", "BLZ", "COK", "PLW", "TUV", "VUT", "BRB", "DMA", "ATG", "MLT",
  "CYP", "TUR", "GRC", "ROM", "ROU", "UKR", "RUS", "SGP", "GBR", "DEU", "NLD",
  "ITA", "NOR", "DNK", "ARE", "UAE", "HKG", "CHN", "JPN", "KOR", "USA", "CHE",
  "FRA", "ESP", "BGR", "HRV", "GEO", "LBN", "EGY", "SYR", "IND", "IDN", "MYS",
  "PHL", "VNM", "BRA", "ARG", "MEX", "CAN", "AUS", "NZL", "POL", "SWE", "FIN",
  "BEL", "PRT", "IRL", "ISR", "SAU", "QAT", "KWT", "OMN", "BHR", "ZAF", "NGA",
  "MAR", "TUN", "DZA",
]);

const OFFSHORE_COUNTRY_CODES = new Set([
  "MAI", "MHL", "PAN", "LIB", "LBR", "SEY", "SYC", "BVI", "VGB", "CYM", "BHS",
  "VCT", "KNA", "BLZ", "COK", "PLW", "TUV", "VUT", "BRB", "DMA", "ATG",
]);

export function stripMaritimeCountrySuffix(raw: string): {
  cleanName: string;
  countryCode: string | null;
} {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(.*?)[.\s]*[-–—]\s*([A-Za-z]{3})\s*$/);
  if (match) {
    const code = match[2].toUpperCase();
    const base = match[1].replace(/[.\s]+$/, "").trim();
    if (MARITIME_COUNTRY_CODES.has(code) && base.length >= 3) {
      return { cleanName: base, countryCode: code };
    }
  }
  return { cleanName: trimmed, countryCode: null };
}

export function isLikelyOffshoreShell(raw: string): boolean {
  const { countryCode } = stripMaritimeCountrySuffix(raw);
  if (countryCode && OFFSHORE_COUNTRY_CODES.has(countryCode)) return true;
  return /ajeltake|trust company complex|marshall islands|st\.?\s*kitts/i.test(raw);
}

function asciiFoldUpper(raw: string): string {
  return raw
    .replace(/İ/g, "I")
    .replace(/ı/g, "I")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCompanyName(raw: string): string {
  const { cleanName } = stripMaritimeCountrySuffix(raw);
  let clean = asciiFoldUpper(cleanName);
  if (!clean) return "";

  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of LEGAL_SUFFIXES) {
      if (clean === suffix) break;
      const tail = ` ${suffix}`;
      if (clean.endsWith(tail)) {
        const candidate = clean.slice(0, -tail.length).trim();
        if (candidate.length >= 3) {
          clean = candidate;
          changed = true;
          break;
        }
      }
    }
  }
  return clean;
}

export interface CompanyRecord {
  id?: string;
  normalized_name: string;
  display_name: string;
  country?: string | null;
  website?: string | null;
  domain?: string | null;
  phone?: string | null;
  address?: string | null;
  emails: CompanyEmail[];
  source?: string | null;
  last_crawled_at?: string | null;
}

export function mergeCompanyEmails(
  companyName: string,
  ...lists: Array<Array<Partial<CompanyEmail>> | undefined | null>
): CompanyEmail[] {
  const byEmail = new Map<string, CompanyEmail>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const value = typeof item?.value === "string" ? item.value.trim().toLowerCase() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
      if (!isRelevantMailbox(value)) continue;

      const existing = byEmail.get(value);
      const validOrder: readonly string[] = CONTACT_TYPE_ORDER;
      const type = item.type && validOrder.includes(item.type)
        ? item.type
        : classifyMailboxType(value);
      const merged: CompanyEmail = {
        value,
        type,
        company: item.company || existing?.company || companyName,
        ...(item.source || existing?.source ? { source: item.source || existing?.source } : {}),
        ...(item.verified_mx || existing?.verified_mx
          ? { verified_mx: Boolean(item.verified_mx ?? existing?.verified_mx) }
          : {}),
      };
      byEmail.set(value, merged);
    }
  }

  return [...byEmail.values()].sort((a, b) => {
    const ai = CONTACT_TYPE_ORDER.indexOf(a.type as MailboxType);
    const bi = CONTACT_TYPE_ORDER.indexOf(b.type as MailboxType);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

export async function findCachedCompany(
  db: SupabaseClient,
  companyName: string,
): Promise<CompanyRecord | null> {
  const normalized = normalizeCompanyName(companyName);
  if (!normalized) return null;

  try {
    const { data, error } = await db
      .from("companies")
      .select("id, normalized_name, display_name, country, website, domain, phone, address, emails, source, last_crawled_at")
      .eq("normalized_name", normalized)
      .maybeSingle();

    if (error || !data) return null;
    const emails = mergeCompanyEmails(data.display_name || companyName, data.emails);
    return {
      ...data,
      emails,
    };
  } catch {
    return null;
  }
}

export async function upsertCompany(
  db: SupabaseClient,
  entry: {
    name: string;
    country?: string | null;
    website?: string | null;
    phone?: string | null;
    address?: string | null;
    emails?: Array<Partial<CompanyEmail>>;
    source?: string | null;
    crawled?: boolean;
  },
): Promise<CompanyRecord | null> {
  const normalized = normalizeCompanyName(entry.name);
  if (!normalized) return null;

  const existing = await findCachedCompany(db, entry.name);
  const cleanWebsite = entry.website ? normalizeWebsiteUrl(entry.website) : null;
  const website = cleanWebsite || existing?.website || null;
  const domain = website ? extractDomain(website) : existing?.domain || null;
  const phone = entry.phone?.trim() || existing?.phone || null;
  const address = entry.address?.trim() || existing?.address || null;
  const emails = mergeCompanyEmails(entry.name, entry.emails, existing?.emails);
  const now = new Date().toISOString();

  const payload = {
    normalized_name: normalized,
    display_name: existing?.display_name || stripMaritimeCountrySuffix(entry.name).cleanName.trim(),
    country: entry.country?.trim() || existing?.country || null,
    website,
    domain,
    phone,
    address,
    emails,
    source: entry.source || existing?.source || null,
    last_crawled_at: entry.crawled ? now : existing?.last_crawled_at || null,
    updated_at: now,
  };

  try {
    const { data, error } = await db
      .from("companies")
      .upsert(payload, { onConflict: "normalized_name" })
      .select("id, normalized_name, display_name, country, website, domain, phone, address, emails, source, last_crawled_at")
      .maybeSingle();
    if (error || !data) return null;
    return {
      ...data,
      emails: mergeCompanyEmails(data.display_name, data.emails),
    };
  } catch {
    return null;
  }
}

export async function backfillCompaniesFromDb(
  db: SupabaseClient,
): Promise<{ vesselsScanned: number; logsScanned: number; companiesSaved: number }> {
  const { data: suppressionRows } = await db.from("email_suppression").select("email, domain");
  const blockedEmails = new Set<string>();
  const blockedDomains = new Set<string>();
  for (const row of suppressionRows ?? []) {
    if (row.email) blockedEmails.add(String(row.email).toLowerCase().trim());
    if (row.domain) blockedDomains.add(String(row.domain).toLowerCase().trim());
  }

  const isSuppressed = (email: string) => {
    const low = email.toLowerCase().trim();
    const dom = extractDomain(low);
    return blockedEmails.has(low) || (!!dom && blockedDomains.has(dom));
  };

  type Bucket = {
    displayName: string;
    country?: string | null;
    website?: string | null;
    emails: Partial<CompanyEmail>[];
    sources: Set<string>;
  };
  const buckets = new Map<string, Bucket>();

  const getBucket = (companyName: string): Bucket | null => {
    const norm = normalizeCompanyName(companyName);
    if (!norm || /^(UNKNOWN|NONE|N A|BILINMIYOR)$/.test(norm)) return null;
    let bucket = buckets.get(norm);
    if (!bucket) {
      bucket = { displayName: companyName.trim(), emails: [], sources: new Set() };
      buckets.set(norm, bucket);
    }
    return bucket;
  };

  // 1) Mevcut gemi kayıtları
  const { data: vessels } = await db
    .from("vessels")
    .select("manager, doc_company, owner, owner_country, company_website, emails")
    .limit(5000);

  for (const v of vessels ?? []) {
    const primaryCompany = [v.manager, v.doc_company, v.owner].find(
      (c) => typeof c === "string" && c.trim().length > 2,
    );
    const rawEmails = Array.isArray(v.emails) ? v.emails : [];

    if (primaryCompany) {
      const b = getBucket(primaryCompany);
      if (b) {
        if (v.owner_country && !b.country) b.country = String(v.owner_country);
        const site = typeof v.company_website === "string" ? normalizeWebsiteUrl(v.company_website) : null;
        if (site && !b.website) b.website = site;
        b.sources.add("vessels");
      }
    }

    for (const item of rawEmails) {
      const val = typeof item?.value === "string" ? item.value.trim().toLowerCase() : "";
      if (!val || isSuppressed(val) || !isRelevantMailbox(val)) continue;
      const targetCompany = (typeof item?.company === "string" && item.company.trim().length > 2)
        ? item.company
        : primaryCompany;
      if (!targetCompany) continue;
      const b = getBucket(targetCompany);
      if (!b) continue;
      b.emails.push({
        value: val,
        type: item.type || classifyMailboxType(val),
        source: typeof item.source === "string" ? item.source : undefined,
        company: b.displayName,
        verified_mx: typeof item.verified_mx === "boolean" ? item.verified_mx : undefined,
      });
      b.sources.add("vessels");
    }
  }

  // 2) Geçmiş başarılı gönderim kayıtları
  const { data: logs } = await db
    .from("email_outreach_log")
    .select("recipient_email, recipient_company, status")
    .eq("status", "sent")
    .not("recipient_company", "is", null)
    .limit(10_000);

  for (const row of logs ?? []) {
    const email = typeof row.recipient_email === "string" ? row.recipient_email.trim().toLowerCase() : "";
    const company = typeof row.recipient_company === "string" ? row.recipient_company.trim() : "";
    if (!email || !company || isSuppressed(email) || !isRelevantMailbox(email)) continue;
    const dom = extractDomain(email);
    if (!dom || FREE_WEBMAIL_DOMAINS.has(dom)) continue;

    const b = getBucket(company);
    if (!b) continue;
    b.emails.push({
      value: email,
      type: classifyMailboxType(email),
      company: b.displayName,
    });
    b.sources.add("outreach_log");
  }

  let saved = 0;
  for (const [, bucket] of buckets) {
    if (!bucket.website && bucket.emails.length === 0) continue;
    const res = await upsertCompany(db, {
      name: bucket.displayName,
      country: bucket.country,
      website: bucket.website,
      emails: bucket.emails,
      source: `backfill:${[...bucket.sources].join("+")}`,
    });
    if (res) saved++;
  }

  return {
    vesselsScanned: vessels?.length ?? 0,
    logsScanned: logs?.length ?? 0,
    companiesSaved: saved,
  };
}
