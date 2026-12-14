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
  isIgnoredEmailDomain,
  isRelevantMailbox,
  type MailboxType,
  normalizeWebsiteUrl,
} from "./website-crawler.ts";
import { normalizeWhatsappNumber } from "../shared/whatsapp.ts";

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

export interface CompanyVesselRef {
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  flag?: string | null;
  role?: string;
  last_seen_at?: string | null;
}

export interface CompanyRecord {
  id?: string;
  normalized_name: string;
  display_name: string;
  country?: string | null;
  website?: string | null;
  domain?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
  emails: CompanyEmail[];
  vessels: CompanyVesselRef[];
  source?: string | null;
  last_crawled_at?: string | null;
}

export function mergeCompanyVessels(
  ...lists: Array<Array<Partial<CompanyVesselRef>> | undefined | null>
): CompanyVesselRef[] {
  const byKey = new Map<string, CompanyVesselRef>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const mmsi = typeof item?.mmsi === "string" ? item.mmsi.trim() : "";
      const imo = typeof item?.imo === "string" ? item.imo.trim() : "";
      const key = imo || mmsi;
      if (!key) continue;
      const existing = byKey.get(key);
      byKey.set(key, {
        mmsi: mmsi || existing?.mmsi || "",
        imo: imo || existing?.imo || null,
        name: (typeof item?.name === "string" && item.name.trim()) ? item.name.trim() : (existing?.name ?? null),
        flag: (typeof item?.flag === "string" && item.flag.trim()) ? item.flag.trim() : (existing?.flag ?? null),
        role: (typeof item?.role === "string" && item.role.trim()) ? item.role.trim() : existing?.role,
        last_seen_at: item?.last_seen_at || existing?.last_seen_at || null,
      });
    }
  }
  return [...byKey.values()].slice(0, 50);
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
      if (!isRelevantMailbox(value) || isIgnoredEmailDomain(value)) continue;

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
      .select("id, normalized_name, display_name, country, website, domain, phone, whatsapp, address, emails, vessels, source, last_crawled_at")
      .eq("normalized_name", normalized)
      .maybeSingle();

    if (error || !data) return null;
    const emails = mergeCompanyEmails(data.display_name || companyName, data.emails);
    const vessels = mergeCompanyVessels(data.vessels);
    return {
      ...data,
      emails,
      vessels,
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
    whatsapp?: string | null;
    address?: string | null;
    emails?: Array<Partial<CompanyEmail>>;
    vessel?: CompanyVesselRef | null;
    vessels?: Array<Partial<CompanyVesselRef>>;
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
  const whatsapp = normalizeWhatsappNumber(entry.whatsapp) || normalizeWhatsappNumber(existing?.whatsapp) || null;
  const address = entry.address?.trim() || existing?.address || null;
  const emails = mergeCompanyEmails(entry.name, entry.emails, existing?.emails);
  const vessels = mergeCompanyVessels(
    entry.vessel ? [entry.vessel] : null,
    entry.vessels,
    existing?.vessels,
  );
  const now = new Date().toISOString();

  const payload = {
    normalized_name: normalized,
    display_name: existing?.display_name || stripMaritimeCountrySuffix(entry.name).cleanName.trim(),
    country: entry.country?.trim() || existing?.country || null,
    website,
    domain,
    phone,
    whatsapp,
    address,
    emails,
    vessels,
    source: entry.source || existing?.source || null,
    last_crawled_at: entry.crawled ? now : existing?.last_crawled_at || null,
    updated_at: now,
  };

  try {
    const { data, error } = await db
      .from("companies")
      .upsert(payload, { onConflict: "normalized_name" })
      .select("id, normalized_name, display_name, country, website, domain, phone, whatsapp, address, emails, vessels, source, last_crawled_at")
      .maybeSingle();
    if (error || !data) return null;
    return {
      ...data,
      emails: mergeCompanyEmails(data.display_name, data.emails),
      vessels: mergeCompanyVessels(data.vessels),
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
    phone?: string | null;
    whatsapp?: string | null;
    address?: string | null;
    emails: Partial<CompanyEmail>[];
    vessels: CompanyVesselRef[];
    sources: Set<string>;
  };
  const buckets = new Map<string, Bucket>();

  const getBucket = (companyName: string): Bucket | null => {
    const norm = normalizeCompanyName(companyName);
    if (!norm || /^(UNKNOWN|NONE|N A|BILINMIYOR)$/.test(norm)) return null;
    let bucket = buckets.get(norm);
    if (!bucket) {
      bucket = {
        displayName: stripMaritimeCountrySuffix(companyName).cleanName.trim() || companyName.trim(),
        emails: [],
        vessels: [],
        sources: new Set(),
      };
      buckets.set(norm, bucket);
    }
    return bucket;
  };

  // 1) Mevcut gemi kayıtları
  const { data: vessels } = await db
    .from("vessels")
    .select("mmsi, imo, name, flag, manager, doc_company, owner, owner_country, company_website, company_phone, company_whatsapp, company_address, emails, last_seen_at")
    .limit(5000);

  for (const v of vessels ?? []) {
    const primaryCompany = [v.manager, v.doc_company, v.owner].find(
      (c) => typeof c === "string" && c.trim().length > 2,
    );
    const rawEmails = Array.isArray(v.emails) ? v.emails : [];
    const vesselRef: CompanyVesselRef | null = v.mmsi
      ? {
        mmsi: String(v.mmsi),
        imo: v.imo ? String(v.imo) : null,
        name: v.name ? String(v.name) : null,
        flag: v.flag ? String(v.flag) : null,
        last_seen_at: v.last_seen_at ? String(v.last_seen_at) : null,
      }
      : null;

    if (primaryCompany) {
      const b = getBucket(primaryCompany);
      if (b) {
        if (v.owner_country && !b.country) b.country = String(v.owner_country);
        const site = typeof v.company_website === "string" ? normalizeWebsiteUrl(v.company_website) : null;
        if (site && !b.website) b.website = site;
        if (v.company_phone && !b.phone) b.phone = String(v.company_phone);
        const wa = typeof v.company_whatsapp === "string" ? normalizeWhatsappNumber(v.company_whatsapp) : null;
        if (wa && !b.whatsapp) b.whatsapp = wa;
        if (v.company_address && !b.address) b.address = String(v.company_address);
        if (vesselRef) b.vessels.push(vesselRef);
        b.sources.add("vessels");
      }
    }

    for (const item of rawEmails) {
      const val = typeof item?.value === "string" ? item.value.trim().toLowerCase() : "";
      if (!val || isSuppressed(val) || !isRelevantMailbox(val) || isIgnoredEmailDomain(val)) continue;
      const targetCompany = (typeof item?.company === "string" && item.company.trim().length > 2)
        ? item.company
        : primaryCompany;
      if (!targetCompany) continue;
      const b = getBucket(targetCompany);
      if (!b) continue;
      if (vesselRef) b.vessels.push(vesselRef);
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
    .select("mmsi, imo, vessel_name, recipient_email, recipient_company, status, sent_at")
    .eq("status", "sent")
    .not("recipient_company", "is", null)
    .limit(10_000);

  for (const row of logs ?? []) {
    const email = typeof row.recipient_email === "string" ? row.recipient_email.trim().toLowerCase() : "";
    const company = typeof row.recipient_company === "string" ? row.recipient_company.trim() : "";
    if (!email || !company || isSuppressed(email) || !isRelevantMailbox(email) || isIgnoredEmailDomain(email)) continue;
    const dom = extractDomain(email);
    if (!dom || FREE_WEBMAIL_DOMAINS.has(dom)) continue;

    const b = getBucket(company);
    if (!b) continue;
    if (row.mmsi) {
      b.vessels.push({
        mmsi: String(row.mmsi),
        imo: row.imo ? String(row.imo) : null,
        name: row.vessel_name ? String(row.vessel_name) : null,
        last_seen_at: row.sent_at ? String(row.sent_at) : null,
      });
    }
    b.emails.push({
      value: email,
      type: classifyMailboxType(email),
      company: b.displayName,
    });
    b.sources.add("outreach_log");
  }

  let saved = 0;
  for (const [, bucket] of buckets) {
    if (!bucket.website && !bucket.phone && !bucket.address && bucket.emails.length === 0) continue;
    const res = await upsertCompany(db, {
      name: bucket.displayName,
      country: bucket.country,
      website: bucket.website,
      phone: bucket.phone,
      whatsapp: bucket.whatsapp,
      address: bucket.address,
      emails: bucket.emails,
      vessels: bucket.vessels,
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

export async function cleanupJunkEmailsFromDb(
  db: SupabaseClient,
): Promise<{ companiesCleaned: number; vesselsCleaned: number; emailsRemoved: number }> {
  let companiesCleaned = 0;
  let vesselsCleaned = 0;
  let emailsRemoved = 0;

  // 1) companies tablosundan çöp e-posta/web sitesi temizliği
  const { data: companyRows } = await db
    .from("companies")
    .select("id, website, domain, emails")
    .limit(5000);

  for (const row of companyRows ?? []) {
    const rawEmails = Array.isArray(row.emails) ? row.emails : [];
    const cleanedEmails = rawEmails.filter((item) => {
      const val = typeof item?.value === "string" ? item.value.trim().toLowerCase() : "";
      return val && !isIgnoredEmailDomain(val);
    });
    const removedHere = rawEmails.length - cleanedEmails.length;
    const badWebsite = typeof row.website === "string" && row.website.trim() !== "" &&
      !normalizeWebsiteUrl(row.website);

    if (removedHere > 0 || badWebsite) {
      const patch: Record<string, unknown> = {
        emails: cleanedEmails,
        updated_at: new Date().toISOString(),
      };
      if (badWebsite) {
        patch.website = null;
        patch.domain = null;
      }
      const { error } = await db.from("companies").update(patch).eq("id", row.id);
      if (!error) {
        companiesCleaned++;
        emailsRemoved += removedHere;
      }
    }
  }

  // 2) vessels tablosundan çöp e-posta/web sitesi temizliği
  const { data: vesselRows } = await db
    .from("vessels")
    .select("mmsi, company_website, emails")
    .limit(5000);

  for (const row of vesselRows ?? []) {
    const rawEmails = Array.isArray(row.emails) ? row.emails : [];
    const cleanedEmails = rawEmails.filter((item) => {
      const val = typeof item?.value === "string" ? item.value.trim().toLowerCase() : "";
      return val && !isIgnoredEmailDomain(val);
    });
    const removedHere = rawEmails.length - cleanedEmails.length;
    const badWebsite = typeof row.company_website === "string" &&
      row.company_website.trim() !== "" &&
      !normalizeWebsiteUrl(row.company_website);

    if (removedHere > 0 || badWebsite) {
      const patch: Record<string, unknown> = {};
      if (removedHere > 0) {
        patch.emails = cleanedEmails.length > 0 ? cleanedEmails : null;
      }
      if (badWebsite) {
        patch.company_website = null;
      }
      const { error } = await db.from("vessels").update(patch).eq("mmsi", row.mmsi);
      if (!error) {
        vesselsCleaned++;
        emailsRemoved += removedHere;
      }
    }
  }

  return { companiesCleaned, vesselsCleaned, emailsRemoved };
}
