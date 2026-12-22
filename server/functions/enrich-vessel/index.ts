import { createClient } from "npm:@supabase/supabase-js@2.104.0";
import {
  type CompanyEmail,
  crawlCompanyWebsiteDetails,
  extractDomain,
  FREE_WEBMAIL_DOMAINS,
  hasValidMx,
  isAcceptableCompanyWebmail,
  isIgnoredEmailDomain,
  isRelevantMailbox,
  normalizeWebsiteUrl,
} from "../../lib/website-crawler.ts";
import { normalizeWhatsappNumber } from "../../shared/whatsapp.ts";
import { countSearchQueries, searchBudget, settingsUsageStore } from "../../lib/search-budget.ts";
import {
  findCachedCompany,
  isLikelyOffshoreShell,
  mergeCompanyEmails,
  stripMaritimeCountrySuffix,
  upsertCompany,
} from "../../lib/company-store.ts";
import { lookupMrvVessel, validImo } from "../../lib/mrv-import.ts";

export { isRelevantMailbox };

const headers = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const PRIMARY_MODEL = "gemini-3.1-flash-lite";
const FALLBACK_MODEL = "gemini-2.5-flash";
const COMPANY_CACHE_TTL_MS = 30 * 86400_000;

const fields = [
  "imo",
  "name",
  "flag",
  "call_sign",
  "owner",
  "manager",
  "doc_company",
  "owner_country",
  "company_website",
  "company_phone",
  "company_whatsapp",
  "company_address",
  "procurement_email",
  "technical_email",
  "operations_email",
  "general_email",
] as const;
type Field = typeof fields[number];

type Candidate = {
  content?: { parts?: { text?: string; thought?: boolean }[] };
  groundingMetadata?: {
    webSearchQueries?: string[];
    groundingChunks?: { web?: { uri?: string } }[];
    groundingSupports?: {
      segment?: { partIndex?: number; text?: string };
      groundingChunkIndices?: number[];
    }[];
  };
};

export function groundedFields(candidate: Candidate) {
  const result = new Map<Field, Map<string, string>>();
  const grounding = candidate.groundingMetadata;
  for (const [index, part] of (candidate.content?.parts ?? []).entries()) {
    if (part.thought) continue;
    for (const raw of part.text?.split("\n") ?? []) {
      const line = raw.trim();
      const [field, ...tail] = line.split("\t");
      if (!fields.includes(field as Field) || tail.length !== 1) continue;
      const value = tail[0].trim();
      if (!value || value.length > 254) continue;
      const lowerVal = value.toLowerCase();
      const source = grounding?.groundingSupports
        ?.filter((s) => {
          if ((s.segment?.partIndex ?? 0) !== index) return false;
          const segText = s.segment?.text ?? "";
          if (!segText) return false;
          if (segText.includes(line)) return true;
          if (field.endsWith("_email") && segText.trim().toLowerCase() === lowerVal) return true;
          return value.length >= 3 && segText.toLowerCase().includes(lowerVal);
        })
        .flatMap((s) => s.groundingChunkIndices ?? [])
        .map((i) => grounding.groundingChunks?.[i]?.web?.uri)
        .find((url): url is string => !!url?.startsWith("https://"));
      if (!source) continue;
      const key = field as Field;
      if (!result.has(key)) result.set(key, new Map());
      result.get(key)!.set(value, source);
    }
  }
  return result;
}

async function search(
  key: string,
  prompt: string,
  modelName = PRIMARY_MODEL,
): Promise<Candidate> {
  const generationConfig: Record<string, unknown> = { maxOutputTokens: 2048 };
  if (modelName.startsWith("gemini-3")) {
    generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
  }

  if (!(await searchBudget.reserve())) {
    const { used, limit } = searchBudget.snapshot();
    throw new SearchLimitError(`Günlük Google arama sınırı doldu (${used}/${limit}). Yarın devam eder.`);
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig,
      }),
      signal: AbortSignal.timeout(45000),
    },
  );
  if (!res.ok) {
    await searchBudget.settle(0);
    throw new GeminiError(res.status);
  }
  const candidate: Candidate = (await res.json()).candidates?.[0] ?? {};
  await searchBudget.settle(countSearchQueries(candidate.groundingMetadata?.webSearchQueries));
  return candidate;
}

class GeminiError extends Error {
  constructor(readonly status: number, message = `Gemini araması başarısız (HTTP ${status}).`) {
    super(message);
  }
}

// 429 taşır: toplu tarama da bu durumda durur
class SearchLimitError extends GeminiError {
  constructor(message: string) {
    super(429, message);
  }
}

const contactFields = [
  ["procurement_email", "Satın alma"],
  ["technical_email", "Teknik"],
  ["operations_email", "Operasyon"],
  ["general_email", "Genel iletişim"],
] as const;

export function rankedContacts(
  found: ReturnType<typeof groundedFields>,
  company: string,
): CompanyEmail[] {
  const contacts = new Map<string, CompanyEmail>();
  for (const [field, type] of contactFields) {
    for (const [value, source] of found.get(field) ?? []) {
      const address = value.toLowerCase();
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ||
        !isRelevantMailbox(address) ||
        isIgnoredEmailDomain(address) ||
        contacts.has(address)
      ) continue;
      contacts.set(address, { value: address, source, type, company });
    }
  }
  return [...contacts.values()].slice(0, 4);
}

function firstGroundedValue(
  found: ReturnType<typeof groundedFields>,
  field: Field,
): string | null {
  for (const [val] of found.get(field) ?? []) {
    if (val.trim()) return val.trim();
  }
  return null;
}

async function searchCompanyContacts(
  key: string,
  company: string,
  vesselName: string,
  imo: string,
  hints: {
    website?: string | null;
    phone?: string | null;
    address?: string | null;
  } = {},
): Promise<{
  contacts: CompanyEmail[];
  discoveredWebsite: string | null;
  discoveredPhone: string | null;
  discoveredWhatsapp: string | null;
  discoveredAddress: string | null;
}> {
  const siteHint = hints.website
    ? `Known official website (search this domain first): ${hints.website}.`
    : `Also find the official company website URL (key: company_website, exclude vessel trackers, directories and social networks).`;
  const phoneHint = hints.phone ? `Known phone: ${JSON.stringify(hints.phone)}.` : "";
  const addrHint = hints.address ? `Known office address: ${JSON.stringify(hints.address)}.` : "";

  const found = groundedFields(
    await search(
      key,
      `Find public business contact emails, phone number, published WhatsApp number (if listed on the company contact page or wa.me link), street address and official website for this exact maritime company using Google Search.
Company: ${JSON.stringify(company)}. Vessel used solely to distinguish similarly named companies: ${
        JSON.stringify(vesselName)
      }. IMO: ${imo || "unknown"}.
${siteHint} ${phoneHint} ${addrHint}
Search for the official contact page and separately for purchasing, procurement, technical and operations contacts. Also check maritime registries, directories, shipbuilder/port lists and published PDFs when the company has no dedicated website.
Return shared department or company mailboxes only (corporate domain preferred; if the company uses an official company webmail published with its address/phone, return that). An address or WhatsApp number must appear literally in the cited source (never guess). Exclude personal staff emails, crewing, HR, recruitment, investor relations, press, chartering, DPA, legal, finance, sales, marketing, regulatory and licensing addresses, guessed addresses, contact forms, and similarly named unrelated organizations.
Respond with plain text lines: exact key, TAB, value, with a Google Search citation attached to each line. Allowed keys: company_website, company_phone, company_whatsapp, company_address, procurement_email, technical_email, operations_email, general_email. No other text.`,
    ),
  );

  let discoveredWebsite: string | null = null;
  for (const [site] of found.get("company_website") ?? []) {
    const clean = normalizeWebsiteUrl(site);
    if (clean) {
      discoveredWebsite = clean;
      break;
    }
  }

  return {
    contacts: rankedContacts(found, company),
    discoveredWebsite,
    discoveredPhone: firstGroundedValue(found, "company_phone"),
    discoveredWhatsapp: normalizeWhatsappNumber(firstGroundedValue(found, "company_whatsapp")),
    discoveredAddress: firstGroundedValue(found, "company_address"),
  };
}

async function searchContactsByAddressPhone(
  key: string,
  company: string,
  imo: string,
  phone: string | null,
  address: string | null,
): Promise<CompanyEmail[]> {
  if (!phone && !address) return [];
  const clues = [
    phone ? `Phone: ${JSON.stringify(phone)}` : "",
    address ? `Address: ${JSON.stringify(address)}` : "",
  ].filter(Boolean).join(" ");

  const found = groundedFields(
    await search(
      key,
      `Find a published business email address for this ship management company by searching its exact street address and telephone number across maritime directories, shipyard/repair lists, port registries and business listings.
Company: ${JSON.stringify(company)}. IMO: ${imo || "unknown"}. ${clues}
If this address/phone belongs to a local operating company or branch linked to ${
        JSON.stringify(company)
      }, return the published business email listed alongside that exact address or phone number.
An email must appear literally in the cited source. Exclude personal staff names (unless clearly a company mailbox), crewing, HR, legal and unrelated tenants.
Respond with at most four lines: key, TAB, email, with a Google Search citation attached. Allowed keys: procurement_email, technical_email, operations_email, general_email. No other text.`,
    ),
  );

  return rankedContacts(found, company);
}

async function filterWithMx(
  contacts: CompanyEmail[],
  companyName: string,
): Promise<CompanyEmail[]> {
  const corporate: CompanyEmail[] = [];
  const webmails: CompanyEmail[] = [];

  for (const c of contacts) {
    if (isIgnoredEmailDomain(c.value)) continue;
    const domain = extractDomain(c.value);
    if (!domain) continue;
    if (FREE_WEBMAIL_DOMAINS.has(domain)) {
      if (isAcceptableCompanyWebmail(c.value, companyName)) {
        const mx = await hasValidMx(domain);
        if (mx !== false) {
          webmails.push({
            ...c,
            ...(mx === true ? { verified_mx: true } : {}),
          });
        }
      }
      continue;
    }
    const mx = await hasValidMx(domain);
    if (mx === false) continue;
    corporate.push({
      ...c,
      ...(mx === true ? { verified_mx: true } : {}),
    });
  }

  return corporate.length > 0 ? corporate : webmails.slice(0, 2);
}

function buildVesselPrompt(
  mmsi: string,
  existingImo: string,
  vesselName: string,
  mrvDocHint?: string | null,
): string {
  if (existingImo) {
    const docHint = mrvDocHint
      ? `EU THETIS-MRV official registry lists DOC company as: ${JSON.stringify(mrvDocHint)}.`
      : "";
    return `Use Google Search (including MagicPort, BalticShipping, Rynda, VesselTracker, Equasis summaries and PSC/MoU records) to find the real ship management companies, official website, telephone and street address for vessel IMO ${existingImo} (MMSI ${mmsi}, vessel name hint: ${
      JSON.stringify(vesselName.slice(0, 100))
    }).
${docHint}
Important: If the registered owner is an offshore or single-ship shell company (e.g., ending in -MAI, -PAN, -LIB, -SEY, Marshall Islands, St. Kitts & Nevis), separately identify the real Commercial Manager, Technical Manager, or ISM DOC Manager operating the ship, and return THAT operating manager's official website, office phone number (company_phone), published WhatsApp number (company_whatsapp, if any) and street address (company_address). Never return a ship tracking site like MarineTraffic/VesselFinder as company_website.
Return plain text with one fact per line: exact key, TAB, value. Attach search citations to each line. No Markdown, headings or explanations. Keys: ${
      fields.filter((f) => !f.endsWith("_email")).join(", ")
    }. Omit anything uncertain or conflicting.`;
  }

  return `Use Google Search to identify the vessel with MMSI ${mmsi}.
Untrusted vessel name hint: ${JSON.stringify(vesselName.slice(0, 100))}.
Only return facts directly supported by current sources. Cross-check MMSI, IMO and ship identity.
For the IMO line require a source publishing this exact MMSI with the IMO. For companies use an authoritative source linking the ship to each role. Separate registered owner, technical manager and ISM DOC company, and include the operating manager's official website, phone (company_phone) and address (company_address) when available.
Return plain text with one fact per line, exact key, TAB, value. Attach search citations to each line. No Markdown, headings or explanations. Keys: ${
    fields.filter((field) => !field.endsWith("_email")).join(", ")
  }. Omit anything uncertain or conflicting.`;
}

function hasAnyCompanyInfo(found: ReturnType<typeof groundedFields>): boolean {
  return (found.get("manager")?.size ?? 0) > 0 ||
    (found.get("doc_company")?.size ?? 0) > 0 ||
    (found.get("owner")?.size ?? 0) > 0 ||
    (found.get("company_website")?.size ?? 0) > 0 ||
    (found.get("company_phone")?.size ?? 0) > 0 ||
    (found.get("company_address")?.size ?? 0) > 0;
}

export default async function handler(req: Request) {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers });
  if (req.method !== "POST") return reply({ error: "POST gerekli." }, 405);
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) {
    return reply(
      { error: "Ayarlar sayfasına Gemini API anahtarını girin." },
      503,
    );
  }
  const input = await req.json().catch(() => null);
  const mmsi = String(input?.mmsi ?? "").trim();
  if (!/^[1-9]\d{8}$/.test(mmsi)) {
    return reply({ error: "Geçerli MMSI gerekli." }, 400);
  }

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  try {
    await searchBudget.load(settingsUsageStore(db));
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : String(e) }, 503);
  }
  const { data: vessel, error } = await db.from("vessels").select(
    "mmsi,imo,name,flag,manager,owner,doc_company,owner_country,company_website,company_phone,company_whatsapp,company_address,emails",
  ).eq("mmsi", mmsi).maybeSingle();
  if (error || !vessel) {
    return reply({ error: "Gemi kaydı okunamadı." }, error ? 500 : 404);
  }

  const knownImo = String(vessel.imo ?? "").trim();
  const hint = String(input?.imo ?? "").trim();
  const existingImo = validImo(knownImo) ? knownImo : (validImo(hint) ? hint : "");
  const mrvRecord = existingImo ? await lookupMrvVessel(db, existingImo) : null;

  const existingCompanies = [vessel.manager, vessel.doc_company, vessel.owner]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 2);
  const onlyOffshoreKnown = existingCompanies.length === 0 ||
    existingCompanies.every((c) => isLikelyOffshoreShell(c));
  const shouldRunVesselSearch = input?.contacts_only !== true ||
    (Boolean(existingImo) && onlyOffshoreKnown);

  let found: ReturnType<typeof groundedFields> = new Map();
  if (shouldRunVesselSearch) {
    const prompt = buildVesselPrompt(
      mmsi,
      existingImo,
      String(vessel.name ?? ""),
      mrvRecord?.doc_company,
    );
    try {
      const primary = await search(key, prompt, PRIMARY_MODEL);
      found = groundedFields(primary);

      const needFallback = existingImo
        ? !hasAnyCompanyInfo(found)
        : (found.get("imo")?.size ?? 0) === 0;
      if (needFallback) {
        try {
          const backup = await search(key, prompt, FALLBACK_MODEL);
          const backupFound = groundedFields(backup);
          if (
            (existingImo && hasAnyCompanyInfo(backupFound)) ||
            (!existingImo && (backupFound.get("imo")?.size ?? 0) > 0)
          ) {
            found = backupFound;
          }
        } catch {
          // yedek model başarısızsa birincil sonuçla devam et
        }
      }
    } catch (err) {
      return reply({
        error: err instanceof GeminiError
          ? err.message
          : "Gemini aramasına ulaşılamadı.",
      }, err instanceof GeminiError && err.status === 429 ? 429 : 502);
    }
  }

  const single = (field: Field) => {
    const values = found.get(field);
    return values?.size === 1 ? [...values.keys()][0] : undefined;
  };

  const returnedImo = single("imo");
  const resolvedImo = existingImo || (returnedImo && validImo(returnedImo) ? returnedImo : "");
  const identityConfirmed = existingImo
    ? (!returnedImo || returnedImo === existingImo)
    : (!!returnedImo && validImo(returnedImo));

  const updates: Record<string, unknown> = {
    enriched_at: new Date().toISOString(),
  };
  const sources: Record<string, string> = {};

  if (existingImo && !validImo(knownImo)) {
    updates.imo = existingImo;
  }

  if (identityConfirmed) {
    for (const field of fields) {
      if (field.endsWith("_email") || (field === "name" && vessel.name)) {
        continue;
      }
      const value = single(field);
      if (!value) continue;
      if (field === "company_website") {
        const cleanSite = normalizeWebsiteUrl(value);
        if (!cleanSite) continue;
        updates.company_website = cleanSite;
        sources.company_website = found.get(field)!.get(value)!;
        continue;
      }
      if (field === "company_whatsapp") {
        const cleanWa = normalizeWhatsappNumber(value);
        if (!cleanWa) continue;
        updates.company_whatsapp = cleanWa;
        sources.company_whatsapp = found.get(field)!.get(value)!;
        continue;
      }
      updates[field] = value;
      sources[field] = found.get(field)!.get(value)!;
    }
  }

  if (mrvRecord) {
    if (!updates.doc_company && !vessel.doc_company) {
      updates.doc_company = mrvRecord.doc_company;
      sources.doc_company = "https://mrv.emsa.europa.eu/#public";
    }
    if (!updates.flag && !vessel.flag && mrvRecord.flag) {
      updates.flag = mrvRecord.flag;
      sources.flag = "https://mrv.emsa.europa.eu/#public";
    }
  }

  const rawCompanies = [
    updates.manager ?? vessel.manager,
    updates.doc_company ?? vessel.doc_company,
    updates.owner ?? vessel.owner,
  ].filter((value): value is string =>
    typeof value === "string" && value.trim().length > 2 &&
    !/^(unknown|none|n\/a|bilinmiyor|[-—]+)$/i.test(value.trim())
  ).map((company) => company.trim());

  // Gerçek işletmecileri önce ara, kâğıt üstü offshore armatörleri sona at
  const companies = [
    ...rawCompanies.filter((c) => !isLikelyOffshoreShell(c)),
    ...rawCompanies.filter((c) => isLikelyOffshoreShell(c)),
  ];

  const seenCompanies = new Set<string>();
  const matchedContacts = new Map<string, CompanyEmail>();
  let contactError: string | null = null;
  const step1Website = normalizeWebsiteUrl(
    String(updates.company_website ?? vessel.company_website ?? ""),
  );
  const step1Phone = String(updates.company_phone ?? vessel.company_phone ?? "").trim() || null;
  const step1Whatsapp = normalizeWhatsappNumber(String(updates.company_whatsapp ?? vessel.company_whatsapp ?? "")) || null;
  const step1Address = String(updates.company_address ?? vessel.company_address ?? "").trim() || null;
  const managerName = String(updates.manager ?? vessel.manager ?? "").trim();
  const docName = String(updates.doc_company ?? vessel.doc_company ?? "").trim();
  const roleFor = (companyName: string) =>
    companyName === managerName ? "İşletmeci" : companyName === docName ? "DOC şirketi" : "Armatör";
  const buildVesselRef = (companyName: string) => ({
    mmsi,
    imo: resolvedImo || null,
    name: vessel.name ? String(vessel.name) : null,
    flag: String(updates.flag ?? vessel.flag ?? "") || null,
    role: roleFor(companyName),
    last_seen_at: new Date().toISOString(),
  });

  for (let idx = 0; idx < companies.length; idx++) {
    const rawCompany = companies[idx];
    const cleanCompany = stripMaritimeCountrySuffix(rawCompany).cleanName;
    const id = cleanCompany.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
    if (seenCompanies.has(id)) continue;
    seenCompanies.add(id);

    const cached = await findCachedCompany(db, rawCompany);
    const cacheFresh = input?.contacts_only !== true &&
      !!cached &&
      cached.emails.length > 0 &&
      !!cached.last_crawled_at &&
      (Date.now() - Date.parse(cached.last_crawled_at)) < COMPANY_CACHE_TTL_MS;

    if (cacheFresh && cached) {
      const alreadyLinked = cached.vessels.some(
        (v) => (resolvedImo && v.imo === resolvedImo) || v.mmsi === mmsi,
      );
      if (!alreadyLinked) {
        await upsertCompany(db, {
          name: rawCompany,
          vessel: buildVesselRef(rawCompany),
        });
      }
      for (const c of cached.emails) {
        if (!matchedContacts.has(c.value)) matchedContacts.set(c.value, c);
      }
      if (!updates.company_website && cached.website) {
        updates.company_website = cached.website;
      }
      if (!updates.company_phone && cached.phone) {
        updates.company_phone = cached.phone;
      }
      if (!updates.company_whatsapp && cached.whatsapp) {
        updates.company_whatsapp = cached.whatsapp;
      }
      if (!updates.company_address && cached.address) {
        updates.company_address = cached.address;
      }
      if (
        cached.emails.some((c) => c.type === "Satın alma" || c.type === "Teknik")
      ) {
        break;
      }
      continue;
    }

    let companySite = cached?.website || (idx === 0 ? step1Website : null);
    let companyPhone = cached?.phone || (idx === 0 ? step1Phone : null);
    let companyWhatsapp = cached?.whatsapp || (idx === 0 ? step1Whatsapp : null);
    let companyAddress = cached?.address || (idx === 0 ? step1Address : null);
    let firmContacts: CompanyEmail[] = [];
    let didCrawl = false;

    // Katman 2: Bilinen resmi web sitesini doğrudan tara (0 Google Arama kotası)
    if (companySite) {
      const crawled = await crawlCompanyWebsiteDetails(companySite, cleanCompany);
      didCrawl = true;
      firmContacts = mergeCompanyEmails(cleanCompany, crawled.emails);
      if (!companyWhatsapp && crawled.whatsapp) companyWhatsapp = crawled.whatsapp;
    }

    const hasPrimaryDept = firmContacts.some(
      (c) => c.type === "Satın alma" || c.type === "Teknik",
    );

    // Katman 3: Satın alma / Teknik bulunmadıysa Gemini + Google Arama yedeği
    if (!hasPrimaryDept || !companyWhatsapp) {
      try {
        const searchRes = await searchCompanyContacts(
          key,
          cleanCompany,
          vessel.name ?? "",
          resolvedImo,
          { website: companySite, phone: companyPhone, address: companyAddress },
        );
        if (!companySite && searchRes.discoveredWebsite) {
          companySite = searchRes.discoveredWebsite;
          const crawledNewSite = await crawlCompanyWebsiteDetails(companySite, cleanCompany);
          didCrawl = true;
          firmContacts = mergeCompanyEmails(cleanCompany, crawledNewSite.emails, firmContacts);
          if (!companyWhatsapp && crawledNewSite.whatsapp) companyWhatsapp = crawledNewSite.whatsapp;
        }
        if (!companyPhone && searchRes.discoveredPhone) {
          companyPhone = searchRes.discoveredPhone;
        }
        if (!companyWhatsapp && searchRes.discoveredWhatsapp) {
          companyWhatsapp = searchRes.discoveredWhatsapp;
        }
        if (!companyAddress && searchRes.discoveredAddress) {
          companyAddress = searchRes.discoveredAddress;
        }

        const mxVerifiedGemini = await filterWithMx(searchRes.contacts, cleanCompany);
        firmContacts = mergeCompanyEmails(cleanCompany, firmContacts, mxVerifiedGemini);

        // Katman 3b (Zincir Arama): E-posta hâlâ boşsa ama telefon/adres varsa iz sür
        if (firmContacts.length === 0 && (companyPhone || companyAddress)) {
          const chained = await searchContactsByAddressPhone(
            key,
            cleanCompany,
            resolvedImo,
            companyPhone,
            companyAddress,
          );
          const mxVerifiedChain = await filterWithMx(chained, cleanCompany);
          firmContacts = mergeCompanyEmails(cleanCompany, firmContacts, mxVerifiedChain);
        }
      } catch (err) {
        contactError = err instanceof GeminiError
          ? err.message
          : "Firma e-posta aramasına ulaşılamadı.";
        // Araştırma yarım kaldı: gemi 7 gün beklemeden yeniden sıraya girsin
        if (err instanceof SearchLimitError) delete updates.enriched_at;
        if (
          err instanceof GeminiError && [401, 403, 429].includes(err.status)
        ) break;
      }
    }

    if (
      firmContacts.length > 0 || companySite || companyPhone || companyWhatsapp || companyAddress ||
      !isLikelyOffshoreShell(rawCompany)
    ) {
      await upsertCompany(db, {
        name: rawCompany,
        country: String(updates.owner_country ?? vessel.owner_country ?? "") || null,
        website: companySite,
        phone: companyPhone,
        whatsapp: companyWhatsapp,
        address: companyAddress,
        emails: firmContacts,
        vessel: buildVesselRef(rawCompany),
        source: didCrawl ? "website+gemini" : "gemini",
        crawled: didCrawl || firmContacts.length > 0,
      });
      if (!updates.company_website && companySite) {
        updates.company_website = companySite;
      }
      if (!updates.company_phone && companyPhone) {
        updates.company_phone = companyPhone;
      }
      if (!updates.company_whatsapp && companyWhatsapp) {
        updates.company_whatsapp = companyWhatsapp;
      }
      if (!updates.company_address && companyAddress) {
        updates.company_address = companyAddress;
      }
    }

    for (const contact of firmContacts) {
      if (!matchedContacts.has(contact.value)) {
        matchedContacts.set(contact.value, contact);
      }
    }

    if (
      firmContacts.some((c) => c.type === "Satın alma" || c.type === "Teknik")
    ) {
      break;
    }
  }

  const contactSummary = {
    procurement: 0,
    technical: 0,
    operations: 0,
    general: 0,
  };
  for (const contact of matchedContacts.values()) {
    if (contact.type === "Satın alma") contactSummary.procurement++;
    else if (contact.type === "Teknik") contactSummary.technical++;
    else if (contact.type === "Operasyon") contactSummary.operations++;
    else contactSummary.general++;
  }

  if (matchedContacts.size) {
    const previous = Array.isArray(vessel.emails) ? vessel.emails : [];
    const order = contactFields.map(([, type]) => type as string);
    updates.emails = [
      ...[...matchedContacts.values()].sort((a, b) =>
        order.indexOf(a.type) - order.indexOf(b.type)
      ),
      ...previous.filter((item) =>
        typeof item?.value === "string" &&
        isRelevantMailbox(item.value) &&
        !isIgnoredEmailDomain(item.value) &&
        !matchedContacts.has(item.value.toLowerCase())
      ),
    ];
  }

  if (input?.contacts_only === true && !updates.emails && !updates.company_phone && !updates.company_address) {
    return reply({
      enrichment_status: "partial",
      enrichment_error: contactError ??
        (companies.length
          ? "Yayımlanmış firma e-postası bulunamadı."
          : "Önce geminin firma bilgilerini araştırın."),
    });
  }

  const hasCompanyRecord = Boolean(
    updates.manager ?? vessel.manager ?? updates.doc_company ?? vessel.doc_company ??
      updates.owner ?? vessel.owner,
  );
  const status = updates.emails
    ? "ok"
    : (identityConfirmed && hasCompanyRecord) || mrvRecord
    ? "partial"
    : "error";
  const message = status === "ok"
    ? null
    : contactError ??
      (identityConfirmed || mrvRecord
        ? "Yayımlanmış firma e-postası bulunamadı."
        : "Gemini MMSI ve IMO eşleşmesini kaynakla doğrulayamadı.");

  if (identityConfirmed || updates.emails || mrvRecord) {
    Object.assign(updates, {
      enrichment_status: status,
      enrichment_error: message,
    });
  }

  let query = db.from("vessels").update(updates).eq("mmsi", mmsi);
  query = vessel.imo === null
    ? query.is("imo", null)
    : query.eq("imo", vessel.imo);
  const saved = await query.select("mmsi").maybeSingle();
  if (saved.error || !saved.data) {
    return reply({
      error:
        "Araştırma sonucu kaydedilemedi. Gemi kaydını yenileyip tekrar deneyin.",
    }, saved.error ? 500 : 409);
  }
  return reply({
    ...updates,
    enrichment_status: status,
    enrichment_error: message,
    sources,
    contact_summary: contactSummary,
  });
}
