export type EtaCategory = "current" | "missing" | "stale";

export interface EtaInfo {
  category: EtaCategory;
  formatted: string;
  timestamp: number | null;
  daysDiff: number | null;
  sortRank: number;
}

const MS_PER_DAY = 86_400_000;

function parseEtaParts(rawEta: string | null | undefined): {
  month: number;
  day: number;
  hour: number;
  minute: number;
  rawText?: string;
} | null {
  if (!rawEta) return null;
  const trimmed = String(rawEta).trim();
  if (!trimmed || trimmed === "—") return null;

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const month = Number(parsed.Month ?? parsed.month ?? 0);
      const day = Number(parsed.Day ?? parsed.day ?? 0);
      const hour = Number(parsed.Hour ?? parsed.hour ?? 0);
      const minute = Number(parsed.Minute ?? parsed.minute ?? 0);
      if (
        !Number.isFinite(month) ||
        !Number.isFinite(day) ||
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31
      ) {
        return null;
      }
      return {
        month,
        day,
        hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : 0,
        minute: Number.isFinite(minute) && minute >= 0 && minute <= 59 ? minute : 0,
      };
    } catch {
      return null;
    }
  }

  // DD/MM HH:MM formatı
  const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2}))?$/);
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    const hour = Number(slash[3] ?? 0);
    const minute = Number(slash[4] ?? 0);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        month,
        day,
        hour: hour >= 0 && hour <= 23 ? hour : 0,
        minute: minute >= 0 && minute <= 59 ? minute : 0,
      };
    }
    return null;
  }

  return { month: 0, day: 0, hour: 0, minute: 0, rawText: trimmed };
}

export function classifyEta(
  rawEta: string | null | undefined,
  now: Date = new Date(),
  staleDays = 30,
): EtaInfo {
  const parts = parseEtaParts(rawEta);
  if (!parts) {
    return {
      category: "missing",
      formatted: "—",
      timestamp: null,
      daysDiff: null,
      sortRank: 1,
    };
  }
  if (parts.rawText) {
    return {
      category: "missing",
      formatted: parts.rawText,
      timestamp: null,
      daysDiff: null,
      sortRank: 1,
    };
  }

  const { month, day, hour, minute } = parts;
  const nowMs = now.getTime();
  let year = now.getUTCFullYear();
  let ts = Date.UTC(year, month - 1, day, hour, minute);
  let daysDiff = (ts - nowMs) / MS_PER_DAY;

  if (daysDiff > 90) {
    year -= 1;
    ts = Date.UTC(year, month - 1, day, hour, minute);
    daysDiff = (ts - nowMs) / MS_PER_DAY;
  } else if (daysDiff < -275) {
    year += 1;
    ts = Date.UTC(year, month - 1, day, hour, minute);
    daysDiff = (ts - nowMs) / MS_PER_DAY;
  }

  const d = String(day).padStart(2, "0");
  const m = String(month).padStart(2, "0");
  const h = String(hour).padStart(2, "0");
  const min = String(minute).padStart(2, "0");
  const formatted = `${d}/${m} ${h}:${min}`;

  const stale = daysDiff <= -staleDays;
  return {
    category: stale ? "stale" : "current",
    formatted,
    timestamp: ts,
    daysDiff,
    sortRank: stale ? 2 : 0,
  };
}

export function isStaleEta(
  rawEta: string | null | undefined,
  now: Date = new Date(),
  staleDays = 30,
): boolean {
  return classifyEta(rawEta, now, staleDays).category === "stale";
}
