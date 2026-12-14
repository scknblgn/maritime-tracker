// Türkiye'ye gelen gemilerin kalıcı sefer geçmişi (`vessel_visits`).
// Bir gemi 7 günden uzun süre ara verip tekrar Türkiye varışlı sinyal verdiğinde
// yeni bir ziyaret olarak kaydedilir; 7 gün içindeki sinyaller aynı ziyarete eklenir.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { isTargetVessel, turkishPort } from "../shared/turkishPorts.ts";
import { getSetting, saveSetting } from "./settings.ts";

export const VISIT_GAP_MS = 7 * 86_400_000;
const TOUCH_THROTTLE_MS = 30 * 60_000;

export interface VisitInputRow {
  mmsi: string;
  imo?: string | null;
  name?: string | null;
  ship_type?: number | null;
  flag?: string | null;
  destination?: string | null;
  last_seen_at?: string | null;
}

interface CachedVisit {
  id: string;
  lastSeenMs: number;
  lastDbTouchMs: number;
  port: string;
  imo: string | null;
  name: string | null;
}

export interface VisitGroup<T extends { mmsi: string; timestampMs: number }> {
  mmsi: string;
  firstMs: number;
  lastMs: number;
  firstEvent: T;
  lastEvent: T;
  events: T[];
}

const activeVisitCache = new Map<string, CachedVisit>();

function validImo(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return /^[1-9]\d{6}$/.test(s) ? s : null;
}

export function resolveTurkishPortName(destination?: string | null): string {
  const clean = String(destination ?? "").trim();
  return turkishPort(clean) || clean || "Türkiye";
}

export function groupEventsIntoVisits<T extends { mmsi: string; timestampMs: number }>(
  events: T[],
  gapMs = VISIT_GAP_MS,
): Array<VisitGroup<T>> {
  const byMmsi = new Map<string, T[]>();
  for (const ev of events) {
    if (!ev.mmsi || !Number.isFinite(ev.timestampMs)) continue;
    let list = byMmsi.get(ev.mmsi);
    if (!list) {
      list = [];
      byMmsi.set(ev.mmsi, list);
    }
    list.push(ev);
  }

  const out: Array<VisitGroup<T>> = [];
  for (const [mmsi, list] of byMmsi) {
    list.sort((a, b) => a.timestampMs - b.timestampMs);
    let current: VisitGroup<T> | null = null;
    for (const ev of list) {
      if (!current || ev.timestampMs - current.lastMs >= gapMs) {
        current = {
          mmsi,
          firstMs: ev.timestampMs,
          lastMs: ev.timestampMs,
          firstEvent: ev,
          lastEvent: ev,
          events: [ev],
        };
        out.push(current);
      } else {
        current.lastMs = ev.timestampMs;
        current.lastEvent = ev;
        current.events.push(ev);
      }
    }
  }
  return out;
}

export async function seedActiveVisitCache(db: SupabaseClient): Promise<number> {
  const cutoffIso = new Date(Date.now() - VISIT_GAP_MS).toISOString();
  const { data, error } = await db
    .from("vessel_visits")
    .select("id, mmsi, imo, vessel_name, port, last_seen_at")
    .gte("last_seen_at", cutoffIso)
    .order("last_seen_at", { ascending: false })
    .limit(5000);

  if (error) {
    console.warn("[visits] seed cache error:", error.message);
    return 0;
  }

  activeVisitCache.clear();
  for (const row of data ?? []) {
    if (!row.mmsi || activeVisitCache.has(row.mmsi)) continue;
    activeVisitCache.set(row.mmsi, {
      id: row.id,
      lastSeenMs: Date.parse(row.last_seen_at) || Date.now(),
      lastDbTouchMs: 0,
      port: row.port || "Türkiye",
      imo: validImo(row.imo),
      name: row.vessel_name ?? null,
    });
  }
  return activeVisitCache.size;
}

export async function recordVesselVisits(db: SupabaseClient, rows: VisitInputRow[]): Promise<void> {
  if (!rows.length) return;
  const nowMs = Date.now();

  for (const row of rows) {
    const mmsi = String(row.mmsi ?? "").trim();
    if (!/^[1-9]\d{8}$/.test(mmsi)) continue;

    const stampMs = Date.parse(String(row.last_seen_at ?? "")) || nowMs;
    const stampIso = new Date(stampMs).toISOString();
    const port = resolveTurkishPortName(row.destination);
    const rawDest = String(row.destination ?? "").trim() || null;
    const imo = validImo(row.imo);
    const name = String(row.name ?? "").trim() || null;

    try {
      let cached = activeVisitCache.get(mmsi);
      if (!cached) {
        const minIso = new Date(stampMs - VISIT_GAP_MS).toISOString();
        const { data: recent } = await db
          .from("vessel_visits")
          .select("id, imo, vessel_name, port, last_seen_at")
          .eq("mmsi", mmsi)
          .gte("last_seen_at", minIso)
          .order("last_seen_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (recent) {
          cached = {
            id: recent.id,
            lastSeenMs: Date.parse(recent.last_seen_at) || stampMs,
            lastDbTouchMs: 0,
            port: recent.port || port,
            imo: validImo(recent.imo),
            name: recent.vessel_name ?? null,
          };
          activeVisitCache.set(mmsi, cached);
        }
      }

      if (cached && stampMs - cached.lastSeenMs < VISIT_GAP_MS) {
        const portChanged = port !== cached.port;
        const gainedImo = !cached.imo && !!imo;
        const gainedName = !cached.name && !!name;
        const throttleDue = nowMs - cached.lastDbTouchMs >= TOUCH_THROTTLE_MS;

        if (stampMs > cached.lastSeenMs) cached.lastSeenMs = stampMs;
        if (portChanged || gainedImo || gainedName || throttleDue) {
          const patch: Record<string, unknown> = {
            last_seen_at: new Date(cached.lastSeenMs).toISOString(),
          };
          if (portChanged) {
            patch.port = port;
            patch.raw_destination = rawDest;
          }
          if (gainedImo) patch.imo = imo;
          if (gainedName) patch.vessel_name = name;
          if (typeof row.ship_type === "number" && row.ship_type > 0) patch.ship_type = row.ship_type;
          if (row.flag) patch.flag = row.flag;

          const { error: upErr } = await db.from("vessel_visits").update(patch).eq("id", cached.id);
          if (!upErr) {
            cached.lastDbTouchMs = nowMs;
            if (portChanged) cached.port = port;
            if (imo) cached.imo = imo;
            if (name) cached.name = name;
          }
        }
        continue;
      }

      const { data: inserted, error: insErr } = await db
        .from("vessel_visits")
        .insert({
          mmsi,
          imo,
          vessel_name: name,
          ship_type: typeof row.ship_type === "number" && row.ship_type > 0 ? row.ship_type : null,
          flag: row.flag ?? null,
          port,
          raw_destination: rawDest,
          source: "ais",
          first_seen_at: stampIso,
          last_seen_at: stampIso,
        })
        .select("id")
        .single();

      if (!insErr && inserted?.id) {
        activeVisitCache.set(mmsi, {
          id: inserted.id,
          lastSeenMs: stampMs,
          lastDbTouchMs: nowMs,
          port,
          imo,
          name,
        });
      }
    } catch (e) {
      console.warn(`[visits] ${mmsi} kayıt hatası:`, e instanceof Error ? e.message : e);
    }
  }
}

export async function backfillVesselVisitsFromDb(
  db: SupabaseClient,
): Promise<{ skipped?: boolean; existing?: number; inserted?: number }> {
  if (getSetting("VESSEL_VISITS_BACKFILLED") === "true") {
    const cached = await seedActiveVisitCache(db);
    return { skipped: true, existing: cached };
  }

  interface HistEvent {
    mmsi: string;
    timestampMs: number;
    endMs?: number;
    imo: string | null;
    name: string | null;
    shipType: number | null;
    flag: string | null;
    port: string | null;
    rawDest: string | null;
    source: string;
  }

  const events: HistEvent[] = [];
  const fmtErr = (e: { message?: string } | null | undefined) =>
    e?.message || JSON.stringify(e ?? "bilinmeyen hata");

  // 1) Mevcut vessels tablosundaki Türkiye varışlı aktif gemiler (imleç sayfalama — HTTP 416 üretmez)
  let vesselCursor = "";
  for (let page = 0; page < 50; page++) {
    let query = db
      .from("vessels")
      .select("mmsi, imo, name, ship_type, dimension_a, dimension_b, flag, destination, first_seen_at, last_seen_at")
      .order("mmsi", { ascending: true })
      .limit(1000);
    if (vesselCursor) query = query.gt("mmsi", vesselCursor);
    const { data, error } = await query;
    if (error) throw new Error(`vessels backfill okunamadı: ${fmtErr(error)}`);
    const rows = data ?? [];
    if (rows.length === 0) break;
    vesselCursor = String(rows[rows.length - 1].mmsi ?? "");
    for (const v of rows) {
      if (!isTargetVessel(v) || !/^[1-9]\d{8}$/.test(String(v.mmsi ?? ""))) continue;
      const startMs = Date.parse(v.first_seen_at || v.last_seen_at || "") || Date.now();
      const endMs = Math.max(startMs, Date.parse(v.last_seen_at || "") || startMs);
      events.push({
        mmsi: v.mmsi,
        timestampMs: startMs,
        endMs,
        imo: validImo(v.imo),
        name: v.name ?? null,
        shipType: typeof v.ship_type === "number" ? v.ship_type : null,
        flag: v.flag ?? null,
        port: resolveTurkishPortName(v.destination),
        rawDest: v.destination ?? null,
        source: "backfill_vessel",
      });
    }
    if (rows.length < 1000) break;
  }

  // 2) Geçmiş mail kayıtlarından (7 günden eski silinmiş gemiler dahil) tarih izi çıkar
  let logCursor = "";
  for (let page = 0; page < 50; page++) {
    let query = db
      .from("email_outreach_log")
      .select("id, mmsi, imo, vessel_name, sent_at")
      .order("id", { ascending: true })
      .limit(1000);
    if (logCursor) query = query.gt("id", logCursor);
    const { data, error } = await query;
    if (error) throw new Error(`email_outreach_log backfill okunamadı: ${fmtErr(error)}`);
    const rows = data ?? [];
    if (rows.length === 0) break;
    logCursor = String(rows[rows.length - 1].id ?? "");
    for (const r of rows) {
      const mmsi = String(r.mmsi ?? "").trim();
      if (!/^[1-9]\d{8}$/.test(mmsi)) continue;
      const ms = Date.parse(r.sent_at || "");
      if (!Number.isFinite(ms)) continue;
      events.push({
        mmsi,
        timestampMs: ms,
        endMs: ms,
        imo: validImo(r.imo),
        name: r.vessel_name ?? null,
        shipType: null,
        flag: null,
        port: null,
        rawDest: null,
        source: "backfill_log",
      });
    }
    if (rows.length < 1000) break;
  }

  // 3) Canlı AIS tarafından zaten açılmış ziyaretlerle çakışmayı önle
  const existingByMmsi = new Map<string, Array<{ firstMs: number; lastMs: number }>>();
  let visitCursor = "";
  for (let page = 0; page < 20; page++) {
    let query = db
      .from("vessel_visits")
      .select("id, mmsi, first_seen_at, last_seen_at")
      .order("id", { ascending: true })
      .limit(1000);
    if (visitCursor) query = query.gt("id", visitCursor);
    const { data, error } = await query;
    if (error) break;
    const rows = data ?? [];
    if (rows.length === 0) break;
    visitCursor = String(rows[rows.length - 1].id ?? "");
    for (const rv of rows) {
      const firstMs = Date.parse(rv.first_seen_at || "") || 0;
      const lastMs = Date.parse(rv.last_seen_at || "") || firstMs;
      let list = existingByMmsi.get(rv.mmsi);
      if (!list) {
        list = [];
        existingByMmsi.set(rv.mmsi, list);
      }
      list.push({ firstMs, lastMs });
    }
    if (rows.length < 1000) break;
  }

  const groups = groupEventsIntoVisits(events, VISIT_GAP_MS);
  const toInsert = groups
    .map((g) => {
      const vesselEv = g.events.find((e) => e.source === "backfill_vessel");
      const imo = g.events.find((e) => e.imo)?.imo ?? null;
      const name = vesselEv?.name || g.events.find((e) => e.name)?.name || null;
      const firstMs = Math.min(...g.events.map((e) => e.timestampMs));
      const lastMs = Math.max(...g.events.map((e) => e.endMs ?? e.timestampMs));
      return {
        firstMs,
        lastMs,
        row: {
          mmsi: g.mmsi,
          imo,
          vessel_name: name,
          ship_type: vesselEv?.shipType ?? null,
          flag: vesselEv?.flag ?? null,
          port: vesselEv?.port ?? "Türkiye",
          raw_destination: vesselEv?.rawDest ?? null,
          source: vesselEv ? "backfill_vessel" : "backfill_log",
          first_seen_at: new Date(firstMs).toISOString(),
          last_seen_at: new Date(lastMs).toISOString(),
        },
      };
    })
    .filter(({ firstMs, lastMs, row }) => {
      const existingList = existingByMmsi.get(row.mmsi);
      if (!existingList) return true;
      return !existingList.some((ex) => firstMs <= ex.lastMs + VISIT_GAP_MS && lastMs >= ex.firstMs - VISIT_GAP_MS);
    })
    .map((x) => x.row);

  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += 500) {
    const chunk = toInsert.slice(i, i + 500);
    const { error } = await db.from("vessel_visits").insert(chunk);
    if (error) throw new Error(`vessel_visits yazılamadı: ${fmtErr(error)}`);
    inserted += chunk.length;
  }

  await saveSetting(db, "VESSEL_VISITS_BACKFILLED", "true");
  await seedActiveVisitCache(db);
  return { inserted };
}
