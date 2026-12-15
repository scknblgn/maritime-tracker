// Otomatik mail gönderim zamanlayıcısı (saf iş kuralları — test edilebilir modül).
// İki bağımsız kanal destekler:
//   1) "primary": Yeni zenginleştirilmiş gemilere ilk mail (15 dk'da 1, 07:00–20:00)
//   2) "followup": İlk maili gitmiş gemilerin diğer departman maillerine 2 saat arayla takip
//      (gemi başı günde en fazla 3 mail: 1. gün 3, 2. gün 3, ...)

import { classifyEta, type EtaCategory } from "../shared/eta.ts";
import { isTargetVessel } from "../shared/turkishPorts.ts";
import {
  classifyMailboxType,
  CONTACT_TYPE_ORDER,
  extractDomain,
  FREE_WEBMAIL_DOMAINS,
  isIgnoredEmailDomain,
  type MailboxType,
} from "./website-crawler.ts";

export const DAILY_LIMIT = 80;
export const FOLLOWUP_SOFT_CAP = 40;
export const MAX_EMAILS_PER_VESSEL_PER_DAY = 3;
export const MAX_EMAILS_PER_DOMAIN_PER_DAY = 3;
export const FOLLOWUP_DELAY_MS = 2 * 60 * 60 * 1000;
export const FOLLOWUP_MAX_AGE_DAYS = 7;
export const FOLLOWUP_MAX_AGE_MS = FOLLOWUP_MAX_AGE_DAYS * 86_400_000;
export const ACTIVE_HOUR_START = 7; // 07:00 Istanbul dahil
export const ACTIVE_HOUR_END = 20;  // 20:00 Istanbul hariç
export const TZ = "Europe/Istanbul";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type OutreachMode = "primary" | "followup";

export interface VesselEmail {
  company?: string;
  value: string;
  type?: string;
  confidence?: number;
  first_name?: string;
  last_name?: string;
  position?: string;
}

export interface CandidateVessel {
  id?: string;
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  ship_type?: number | null;
  dimension_a?: number | null;
  dimension_b?: number | null;
  destination?: string | null;
  eta?: string | null;
  owner?: string | null;
  manager?: string | null;
  doc_company?: string | null;
  emails: unknown;
  enriched_at?: string | null;
}

export interface SentOutreachLog {
  id?: string;
  mmsi: string;
  recipient_email: string;
  sent_at: string;
}

export interface SuppressionSets {
  emails: Set<string>;
  domains: Set<string>;
}

export interface OutreachPick {
  vessel: CandidateVessel;
  email: VesselEmail;
  addr: string;
  domain: string | null;
  etaCategory: EtaCategory;
  sentTotalBefore: number;
  sentTodayBefore: number;
  mode: OutreachMode;
}

export interface OutreachStats {
  dateStr: string;
  hour: number;
  sentToday: number;
  followupsSentToday: number;
  dailyLimit: number;
  followupSoftCap: number;
  eligibleVessels: number;
}

export type OutreachPlanResult =
  | { pick: OutreachPick; stats: OutreachStats }
  | { pick: null; skipped: string; stats: OutreachStats };

export interface IstanbulClock {
  hour: number;
  dateStr: string;
  dayStartMs: number;
  dayEndMs: number;
  nowMs: number;
}

/** Verilen anı Istanbul saat dilimine çevirir ve gün sınırlarını döndürür. */
export function getIstanbulNow(now: Date = new Date()): IstanbulClock {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  let hour = parseInt(get("hour"), 10);
  if (hour === 24) hour = 0;
  const dateStr = `${get("year")}-${get("month")}-${get("day")}`;
  const dayStartMs = new Date(`${dateStr}T00:00:00+03:00`).getTime();
  const dayEndMs = dayStartMs + 86_400_000 - 1;
  return { hour, dateStr, dayStartMs, dayEndMs, nowMs: now.getTime() };
}

/** Ücretsiz webmail (gmail, hotmail vb.) dışındaki kurumsal alan adını döndürür. */
export function extractCorporateDomain(addr: string): string | null {
  const dom = extractDomain(addr);
  if (!dom || FREE_WEBMAIL_DOMAINS.has(dom)) return null;
  return dom;
}

/** Gemi e-postalarını departman önceliğine göre kararlı biçimde sıralar. */
export function sortVesselEmailsByDepartment(emails: VesselEmail[]): VesselEmail[] {
  const rankOf = (e: VesselEmail): number => {
    const rawType = typeof e?.type === "string" ? e.type.trim() : "";
    const resolved: MailboxType = (CONTACT_TYPE_ORDER as readonly string[]).includes(rawType)
      ? (rawType as MailboxType)
      : classifyMailboxType(String(e?.value || ""), rawType);
    const idx = CONTACT_TYPE_ORDER.indexOf(resolved);
    return idx >= 0 ? idx : CONTACT_TYPE_ORDER.length;
  };

  return emails
    .map((email, index) => ({ email, index, rank: rankOf(email) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((x) => x.email);
}

function isSuppressed(addr: string, suppression: SuppressionSets): boolean {
  if (suppression.emails.has(addr)) return true;
  const dom = addr.split("@")[1];
  return Boolean(dom && suppression.domains.has(dom));
}

/** Bir sonraki gönderilecek maili ve hedef gemiyi belirler. */
export function selectNextOutreachCandidate(input: {
  mode: OutreachMode;
  vessels: CandidateVessel[];
  sentLogs: SentOutreachLog[];
  suppression: SuppressionSets;
  now?: Date;
  extraSkippedPairs?: Set<string>;
}): OutreachPlanResult {
  const now = input.now ?? new Date();
  const { hour, dateStr, dayStartMs, dayEndMs, nowMs } = getIstanbulNow(now);

  const sentByVessel = new Map<string, Set<string>>();
  const totalLogsByVessel = new Map<string, number>();
  const sentTodayByVessel = new Map<string, number>();
  const firstSentAtByVessel = new Map<string, number>();
  const lastSentAtByVessel = new Map<string, number>();
  const todayEmailSet = new Set<string>();
  const domainSentToday = new Map<string, number>();
  const domainLastSentAt = new Map<string, number>();
  let sentToday = 0;

  for (const log of input.sentLogs) {
    const mmsi = String(log.mmsi || "").trim();
    const addr = String(log.recipient_email || "").toLowerCase().trim();
    const ts = new Date(log.sent_at).getTime();
    if (!mmsi || !addr || !Number.isFinite(ts)) continue;

    let vSet = sentByVessel.get(mmsi);
    if (!vSet) {
      vSet = new Set<string>();
      sentByVessel.set(mmsi, vSet);
    }
    vSet.add(addr);
    totalLogsByVessel.set(mmsi, (totalLogsByVessel.get(mmsi) ?? 0) + 1);

    const prevFirst = firstSentAtByVessel.get(mmsi);
    if (prevFirst === undefined || ts < prevFirst) {
      firstSentAtByVessel.set(mmsi, ts);
    }

    const prevLast = lastSentAtByVessel.get(mmsi);
    if (prevLast === undefined || ts > prevLast) {
      lastSentAtByVessel.set(mmsi, ts);
    }

    const corpDom = extractCorporateDomain(addr);
    if (corpDom) {
      const prevDomLast = domainLastSentAt.get(corpDom);
      if (prevDomLast === undefined || ts > prevDomLast) {
        domainLastSentAt.set(corpDom, ts);
      }
    }

    if (ts >= dayStartMs && ts <= dayEndMs) {
      sentToday++;
      todayEmailSet.add(addr);
      sentTodayByVessel.set(mmsi, (sentTodayByVessel.get(mmsi) ?? 0) + 1);
      if (corpDom) {
        domainSentToday.set(corpDom, (domainSentToday.get(corpDom) ?? 0) + 1);
      }
    }
  }

  let followupsSentToday = 0;
  for (const [mmsi, todayCount] of sentTodayByVessel.entries()) {
    const totalCount = totalLogsByVessel.get(mmsi) ?? todayCount;
    const priorBeforeToday = totalCount - todayCount;
    followupsSentToday += priorBeforeToday > 0 ? todayCount : Math.max(0, todayCount - 1);
  }

  const eligibleVesselsList = input.vessels.filter(
    (v) => isTargetVessel(v) && Array.isArray(v.emails) && v.emails.length > 0,
  );

  const stats: OutreachStats = {
    dateStr,
    hour,
    sentToday,
    followupsSentToday,
    dailyLimit: DAILY_LIMIT,
    followupSoftCap: FOLLOWUP_SOFT_CAP,
    eligibleVessels: eligibleVesselsList.length,
  };

  if (hour < ACTIVE_HOUR_START || hour >= ACTIVE_HOUR_END) {
    return { pick: null, skipped: "outside_active_hours", stats };
  }

  if (sentToday >= DAILY_LIMIT) {
    return { pick: null, skipped: "daily_limit", stats };
  }

  if (eligibleVesselsList.length === 0) {
    return { pick: null, skipped: "no_candidates", stats };
  }

  const extraSkippedPairs = input.extraSkippedPairs ?? new Set<string>();

  const pickForMode = (targetMode: OutreachMode): OutreachPick | null => {
    const prepared = eligibleVesselsList
      .map((v) => {
        const mmsi = String(v.mmsi);
        const sentSet = sentByVessel.get(mmsi) ?? new Set<string>();
        const sentTotal = sentSet.size;
        const sentTodayForVessel = sentTodayByVessel.get(mmsi) ?? 0;
        const firstSentAtMs = firstSentAtByVessel.get(mmsi);
        const lastSentAtMs = lastSentAtByVessel.get(mmsi);
        const etaInfo = classifyEta(v.eta, now);
        const enrichedAtMs = v.enriched_at ? new Date(v.enriched_at).getTime() : 0;
        return {
          v,
          mmsi,
          sentSet,
          sentTotal,
          sentTodayForVessel,
          firstSentAtMs,
          lastSentAtMs,
          etaInfo,
          enrichedAtMs: Number.isFinite(enrichedAtMs) ? enrichedAtMs : 0,
        };
      })
      .filter((item) => {
        if (targetMode === "primary") {
          return item.sentTotal === 0;
        }
        return (
          item.sentTotal >= 1 &&
          item.sentTodayForVessel < MAX_EMAILS_PER_VESSEL_PER_DAY &&
          item.firstSentAtMs !== undefined &&
          nowMs - item.firstSentAtMs <= FOLLOWUP_MAX_AGE_MS &&
          item.lastSentAtMs !== undefined &&
          nowMs - item.lastSentAtMs >= FOLLOWUP_DELAY_MS
        );
      })
      .sort((a, b) => {
        if (a.etaInfo.sortRank !== b.etaInfo.sortRank) {
          return a.etaInfo.sortRank - b.etaInfo.sortRank;
        }
        if (targetMode === "followup") {
          const activeA = a.sentTodayForVessel > 0 ? 0 : 1;
          const activeB = b.sentTodayForVessel > 0 ? 0 : 1;
          if (activeA !== activeB) return activeA - activeB;
          const la = a.lastSentAtMs ?? 0;
          const lb = b.lastSentAtMs ?? 0;
          if (la !== lb) return la - lb;
        }
        return a.enrichedAtMs - b.enrichedAtMs;
      });

    for (const item of prepared) {
      const sortedEmails = sortVesselEmailsByDepartment(item.v.emails as VesselEmail[]);
      const nextEmail = sortedEmails.find((e) => {
        const addr = String(e?.value || "").toLowerCase().trim();
        if (!addr || !EMAIL_RE.test(addr)) return false;
        if (isIgnoredEmailDomain(addr)) return false;
        if (item.sentSet.has(addr)) return false;
        if (extraSkippedPairs.has(`${item.mmsi}::${addr}`)) return false;
        if (todayEmailSet.has(addr)) return false;
        if (isSuppressed(addr, input.suppression)) return false;

        const corpDom = extractCorporateDomain(addr);
        if (corpDom) {
          const domSentToday = domainSentToday.get(corpDom) ?? 0;
          if (targetMode === "primary") {
            if (domSentToday > 0) return false;
          } else {
            if (domSentToday >= MAX_EMAILS_PER_DOMAIN_PER_DAY) return false;
            const lastDomTs = domainLastSentAt.get(corpDom);
            if (lastDomTs !== undefined && nowMs - lastDomTs < FOLLOWUP_DELAY_MS) {
              return false;
            }
          }
        }

        return true;
      });

      if (!nextEmail) continue;

      const addr = String(nextEmail.value).toLowerCase().trim();
      return {
        vessel: item.v,
        email: nextEmail,
        addr,
        domain: extractCorporateDomain(addr),
        etaCategory: item.etaInfo.category,
        sentTotalBefore: item.sentTotal,
        sentTodayBefore: item.sentTodayForVessel,
        mode: targetMode,
      };
    }

    return null;
  };

  if (input.mode === "followup") {
    if (followupsSentToday >= FOLLOWUP_SOFT_CAP && pickForMode("primary") !== null) {
      return { pick: null, skipped: "followup_soft_cap", stats };
    }
    const pick = pickForMode("followup");
    if (!pick) {
      return { pick: null, skipped: "no_followup_due", stats };
    }
    return { pick, stats };
  }

  const pick = pickForMode("primary");
  if (!pick) {
    return { pick: null, skipped: "no_primary_candidates", stats };
  }
  return { pick, stats };
}
