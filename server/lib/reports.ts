// Günlük / haftalık performans ve 1-2-3 aylık tekrar gelen gemi raporları hesaplayıcısı.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { isTargetVessel } from "../shared/turkishPorts.ts";

const TZ = "Europe/Istanbul";
const MS_PER_DAY = 86_400_000;

export interface ReportVisitRow {
  id?: string;
  mmsi: string;
  imo?: string | null;
  vessel_name?: string | null;
  flag?: string | null;
  port: string;
  first_seen_at: string;
  last_seen_at: string;
}

export interface ReportVesselRow {
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  flag?: string | null;
  destination?: string | null;
  ship_type?: number | null;
  dimension_a?: number | null;
  dimension_b?: number | null;
  owner?: string | null;
  manager?: string | null;
  doc_company?: string | null;
  emails?: unknown;
  enriched_at?: string | null;
  enrichment_status?: string | null;
}

export interface ReportCompanyRow {
  id?: string;
  display_name: string;
  normalized_name?: string | null;
  emails?: unknown;
  created_at: string;
}

export interface ReportEmailLogRow {
  mmsi: string;
  imo?: string | null;
  vessel_name?: string | null;
  recipient_email: string;
  recipient_company?: string | null;
  status: string;
  error_message?: string | null;
  sent_at: string;
}

export interface PeriodMetrics {
  label: string;
  visitsCount: number;
  uniqueVessels: number;
  enrichedVessels: number;
  newCompanies: number;
  emailsSent: number;
  emailsFailed: number;
  uniqueRecipients: number;
  uniqueCompaniesEmailed: number;
}

export interface DailySeriesRow {
  date: string;
  label: string;
  visits: number;
  uniqueVessels: number;
  enriched: number;
  newCompanies: number;
  emailsSent: number;
  emailsFailed: number;
  uniqueRecipients: number;
}

export interface RepeatVesselItem {
  key: string;
  mmsi: string;
  imo: string | null;
  vesselName: string | null;
  flag: string | null;
  visitCount: number;
  ports: string[];
  firstVisitAt: string;
  lastVisitAt: string;
  company: string | null;
  hasEmail: boolean;
  emailsSentCount: number;
}

export interface RepeatWindowReport {
  windowDays: number;
  totalVisits: number;
  totalUniqueVessels: number;
  repeatCount: number;
  vessels: RepeatVesselItem[];
}

export interface RecentEmailItem {
  sentAt: string;
  dateKey: string;
  mmsi: string;
  imo: string | null;
  vesselName: string | null;
  recipientCompany: string | null;
  recipientEmail: string;
  status: string;
  errorMessage: string | null;
}

export interface ReportResponse {
  generatedAt: string;
  todayKey: string;
  yesterdayKey: string;
  totals: {
    activeVessels: number;
    totalCompanies: number;
    companiesWithEmail: number;
    totalEmailsSentAllTime: number;
    totalVisitsRecorded: number;
  };
  periods: {
    today: PeriodMetrics;
    yesterday: PeriodMetrics;
    last7Days: PeriodMetrics;
    last30Days: PeriodMetrics;
  };
  dailySeries: DailySeriesRow[];
  repeatVessels: {
    days30: RepeatWindowReport;
    days60: RepeatWindowReport;
    days90: RepeatWindowReport;
  };
  recentEmails: RecentEmailItem[];
}

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const hourFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  hour: "2-digit",
  hour12: false,
});

export function istanbulDateKey(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(d.getTime())) return "";
  return dateFormatter.format(d);
}

export function istanbulHour(now: Date = new Date()): number {
  const h = parseInt(hourFormatter.format(now), 10);
  return h === 24 ? 0 : h;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function formatShortTrDate(dateKey: string): string {
  const [y, m, d] = dateKey.split("-");
  return y && m && d ? `${d}.${m}` : dateKey;
}

function validImo(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return /^[1-9]\d{6}$/.test(s) ? s : null;
}

function shipKey(imo: unknown, mmsi: unknown): string {
  return validImo(imo) || String(mmsi ?? "").trim();
}

function summarizePeriod(
  label: string,
  startKey: string,
  endKey: string,
  visits: Array<{ key: string; dateKey: string }>,
  vessels: Array<{ enrichedKey: string; ok: boolean }>,
  companies: Array<{ createdKey: string }>,
  emailLogs: Array<{ dateKey: string; status: string; email: string; company: string }>,
): PeriodMetrics {
  const uniqueShipKeys = new Set<string>();
  let visitsCount = 0;
  for (const v of visits) {
    if (v.dateKey >= startKey && v.dateKey <= endKey) {
      visitsCount++;
      if (v.key) uniqueShipKeys.add(v.key);
    }
  }

  let enrichedVessels = 0;
  for (const v of vessels) {
    if (v.ok && v.enrichedKey >= startKey && v.enrichedKey <= endKey) {
      enrichedVessels++;
    }
  }

  let newCompanies = 0;
  for (const c of companies) {
    if (c.createdKey >= startKey && c.createdKey <= endKey) {
      newCompanies++;
    }
  }

  let emailsSent = 0;
  let emailsFailed = 0;
  const recipients = new Set<string>();
  const companiesEmailed = new Set<string>();
  for (const l of emailLogs) {
    if (l.dateKey < startKey || l.dateKey > endKey) continue;
    if (l.status === "sent") {
      emailsSent++;
      if (l.email) recipients.add(l.email);
      if (l.company) companiesEmailed.add(l.company.toLowerCase());
    } else if (l.status === "failed") {
      emailsFailed++;
    }
  }

  return {
    label,
    visitsCount,
    uniqueVessels: uniqueShipKeys.size,
    enrichedVessels,
    newCompanies,
    emailsSent,
    emailsFailed,
    uniqueRecipients: recipients.size,
    uniqueCompaniesEmailed: companiesEmailed.size,
  };
}

function buildRepeatWindow(
  windowDays: number,
  nowMs: number,
  visits: ReportVisitRow[],
  vesselByKey: Map<string, ReportVesselRow>,
  companyByKey: Map<string, string>,
  sentCountByKey: Map<string, number>,
): RepeatWindowReport {
  const cutoffMs = nowMs - windowDays * MS_PER_DAY;
  const grouped = new Map<string, {
    key: string;
    mmsi: string;
    imo: string | null;
    vesselName: string | null;
    flag: string | null;
    visitCount: number;
    ports: Set<string>;
    firstVisitAt: string;
    lastVisitAt: string;
    firstMs: number;
    lastMs: number;
  }>();

  let totalVisits = 0;

  for (const v of visits) {
    const startMs = Date.parse(v.first_seen_at);
    const endMs = Math.max(startMs || 0, Date.parse(v.last_seen_at) || 0);
    if (!Number.isFinite(startMs) || endMs < cutoffMs) continue;

    const imo = validImo(v.imo);
    const key = imo || String(v.mmsi ?? "").trim();
    if (!key) continue;

    totalVisits++;
    const port = String(v.port ?? "").trim();
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        key,
        mmsi: v.mmsi,
        imo,
        vesselName: v.vessel_name ?? null,
        flag: v.flag ?? null,
        visitCount: 0,
        ports: new Set<string>(),
        firstVisitAt: v.first_seen_at,
        lastVisitAt: v.last_seen_at,
        firstMs: startMs,
        lastMs: endMs,
      };
      grouped.set(key, entry);
    }

    entry.visitCount++;
    if (port) entry.ports.add(port);
    if (startMs < entry.firstMs) {
      entry.firstMs = startMs;
      entry.firstVisitAt = v.first_seen_at;
    }
    if (endMs >= entry.lastMs) {
      entry.lastMs = endMs;
      entry.lastVisitAt = v.last_seen_at;
      if (v.mmsi) entry.mmsi = v.mmsi;
      if (v.vessel_name) entry.vesselName = v.vessel_name;
      if (v.flag) entry.flag = v.flag;
    }
    if (!entry.imo && imo) entry.imo = imo;
  }

  const repeated: RepeatVesselItem[] = [];
  for (const g of grouped.values()) {
    if (g.visitCount < 2) continue;
    const vesselRow = vesselByKey.get(g.key) || vesselByKey.get(g.mmsi);
    const company =
      (vesselRow ? (vesselRow.manager || vesselRow.doc_company || vesselRow.owner) : null) ||
      companyByKey.get(g.key) ||
      companyByKey.get(g.mmsi) ||
      null;
    const hasEmail = Array.isArray(vesselRow?.emails) && vesselRow.emails.length > 0;
    const specificPorts = [...g.ports].filter((p) => p && p !== "Türkiye");
    const ports = specificPorts.length > 0 ? specificPorts : [...g.ports];

    repeated.push({
      key: g.key,
      mmsi: g.mmsi,
      imo: g.imo,
      vesselName: g.vesselName || vesselRow?.name || null,
      flag: g.flag || vesselRow?.flag || null,
      visitCount: g.visitCount,
      ports,
      firstVisitAt: g.firstVisitAt,
      lastVisitAt: g.lastVisitAt,
      company,
      hasEmail,
      emailsSentCount: sentCountByKey.get(g.key) ?? sentCountByKey.get(g.mmsi) ?? 0,
    });
  }

  repeated.sort((a, b) => (b.visitCount - a.visitCount) || b.lastVisitAt.localeCompare(a.lastVisitAt));

  return {
    windowDays,
    totalVisits,
    totalUniqueVessels: grouped.size,
    repeatCount: repeated.length,
    vessels: repeated,
  };
}

export function buildReportData(input: {
  visits: ReportVisitRow[];
  vessels: ReportVesselRow[];
  companies: ReportCompanyRow[];
  emailLogs: ReportEmailLogRow[];
  totalEmailsSentAllTime?: number;
  totalVisitsRecorded?: number;
  now?: Date;
}): ReportResponse {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const todayKey = istanbulDateKey(now);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const start7Key = shiftDateKey(todayKey, -6);
  const start30Key = shiftDateKey(todayKey, -29);

  const normVisits = input.visits.map((v) => ({
    key: shipKey(v.imo, v.mmsi),
    dateKey: istanbulDateKey(v.first_seen_at),
  }));

  const targetVessels = input.vessels.filter(isTargetVessel);
  const normVessels = targetVessels.map((v) => ({
    enrichedKey: v.enriched_at ? istanbulDateKey(v.enriched_at) : "",
    ok: v.enrichment_status === "ok" || (Array.isArray(v.emails) && v.emails.length > 0),
  }));

  const normCompanies = input.companies.map((c) => ({
    createdKey: istanbulDateKey(c.created_at),
  }));

  const normLogs = input.emailLogs.map((l) => ({
    dateKey: istanbulDateKey(l.sent_at),
    status: String(l.status ?? ""),
    email: String(l.recipient_email ?? "").trim().toLowerCase(),
    company: String(l.recipient_company ?? "").trim(),
  }));

  // Gün-gün son 30 gün serisi (en yeni en üstte)
  const dailySeries: DailySeriesRow[] = [];
  for (let i = 0; i < 30; i++) {
    const dk = shiftDateKey(todayKey, -i);
    const m = summarizePeriod(dk, dk, dk, normVisits, normVessels, normCompanies, normLogs);
    dailySeries.push({
      date: dk,
      label: formatShortTrDate(dk),
      visits: m.visitsCount,
      uniqueVessels: m.uniqueVessels,
      enriched: m.enrichedVessels,
      newCompanies: m.newCompanies,
      emailsSent: m.emailsSent,
      emailsFailed: m.emailsFailed,
      uniqueRecipients: m.uniqueRecipients,
    });
  }

  // Tekrar gelen gemiler için yardımcı indeksler
  const vesselByKey = new Map<string, ReportVesselRow>();
  for (const v of input.vessels) {
    const k = shipKey(v.imo, v.mmsi);
    if (k && !vesselByKey.has(k)) vesselByKey.set(k, v);
    if (v.mmsi && !vesselByKey.has(v.mmsi)) vesselByKey.set(v.mmsi, v);
  }

  const companyByKey = new Map<string, string>();
  const sentCountByKey = new Map<string, number>();
  const sortedLogs = [...input.emailLogs].sort((a, b) => b.sent_at.localeCompare(a.sent_at));
  for (const l of sortedLogs) {
    const k = shipKey(l.imo, l.mmsi);
    if (l.recipient_company) {
      if (k && !companyByKey.has(k)) companyByKey.set(k, l.recipient_company);
      if (l.mmsi && !companyByKey.has(l.mmsi)) companyByKey.set(l.mmsi, l.recipient_company);
    }
    if (l.status === "sent") {
      if (k) sentCountByKey.set(k, (sentCountByKey.get(k) ?? 0) + 1);
      if (l.mmsi && l.mmsi !== k) sentCountByKey.set(l.mmsi, (sentCountByKey.get(l.mmsi) ?? 0) + 1);
    }
  }

  const recentEmails: RecentEmailItem[] = sortedLogs.slice(0, 120).map((l) => ({
    sentAt: l.sent_at,
    dateKey: istanbulDateKey(l.sent_at),
    mmsi: l.mmsi,
    imo: validImo(l.imo),
    vesselName: l.vessel_name ?? null,
    recipientCompany: l.recipient_company ?? null,
    recipientEmail: l.recipient_email,
    status: l.status,
    errorMessage: l.error_message ?? null,
  }));

  const companiesWithEmail = input.companies.filter((c) => Array.isArray(c.emails) && c.emails.length > 0).length;
  const totalEmailsSentFallback = input.emailLogs.filter((l) => l.status === "sent").length;

  return {
    generatedAt: now.toISOString(),
    todayKey,
    yesterdayKey,
    totals: {
      activeVessels: targetVessels.length,
      totalCompanies: input.companies.length,
      companiesWithEmail,
      totalEmailsSentAllTime: input.totalEmailsSentAllTime ?? totalEmailsSentFallback,
      totalVisitsRecorded: input.totalVisitsRecorded ?? input.visits.length,
    },
    periods: {
      today: summarizePeriod("Bugün", todayKey, todayKey, normVisits, normVessels, normCompanies, normLogs),
      yesterday: summarizePeriod("Dün", yesterdayKey, yesterdayKey, normVisits, normVessels, normCompanies, normLogs),
      last7Days: summarizePeriod("Son 7 Gün", start7Key, todayKey, normVisits, normVessels, normCompanies, normLogs),
      last30Days: summarizePeriod("Son 30 Gün", start30Key, todayKey, normVisits, normVessels, normCompanies, normLogs),
    },
    dailySeries,
    repeatVessels: {
      days30: buildRepeatWindow(30, nowMs, input.visits, vesselByKey, companyByKey, sentCountByKey),
      days60: buildRepeatWindow(60, nowMs, input.visits, vesselByKey, companyByKey, sentCountByKey),
      days90: buildRepeatWindow(90, nowMs, input.visits, vesselByKey, companyByKey, sentCountByKey),
    },
    recentEmails,
  };
}

async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message?: string; code?: string } | null }>,
  maxPages = 25,
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * 1000;
    const { data, error } = await fetchPage(from, from + 999);
    if (error) {
      const msg = error.message || JSON.stringify(error);
      // Tam 1000'in katı satırlarda sonraki sayfa PostgREST 416 / PGRST103 döner; güvenle bitir
      if (page > 0 && (!error.message || error.code === "PGRST103" || msg.includes("416"))) {
        break;
      }
      throw new Error(msg);
    }
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function loadAndBuildReport(db: SupabaseClient): Promise<ReportResponse> {
  const now = new Date();
  const cutoff95Iso = new Date(now.getTime() - 95 * MS_PER_DAY).toISOString();

  const [visits, vessels, companies, emailLogs, totalSentRes, totalVisitsRes] = await Promise.all([
    fetchAllPages<ReportVisitRow>((from, to) =>
      db
        .from("vessel_visits")
        .select("id, mmsi, imo, vessel_name, flag, port, first_seen_at, last_seen_at")
        .gte("last_seen_at", cutoff95Iso)
        .order("last_seen_at", { ascending: false })
        .range(from, to)
    ),
    fetchAllPages<ReportVesselRow>((from, to) =>
      db
        .from("vessels")
        .select("mmsi, imo, name, flag, destination, ship_type, dimension_a, dimension_b, owner, manager, doc_company, emails, enriched_at, enrichment_status")
        .range(from, to)
    ),
    fetchAllPages<ReportCompanyRow>((from, to) =>
      db
        .from("companies")
        .select("id, display_name, normalized_name, emails, created_at")
        .range(from, to)
    ),
    fetchAllPages<ReportEmailLogRow>((from, to) =>
      db
        .from("email_outreach_log")
        .select("mmsi, imo, vessel_name, recipient_email, recipient_company, status, error_message, sent_at")
        .gte("sent_at", cutoff95Iso)
        .order("sent_at", { ascending: false })
        .range(from, to)
    ),
    db.from("email_outreach_log").select("id", { count: "exact", head: true }).eq("status", "sent"),
    db.from("vessel_visits").select("id", { count: "exact", head: true }),
  ]);

  return buildReportData({
    visits,
    vessels,
    companies,
    emailLogs,
    totalEmailsSentAllTime: totalSentRes.count ?? undefined,
    totalVisitsRecorded: totalVisitsRes.count ?? undefined,
    now,
  });
}
