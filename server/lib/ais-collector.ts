// Dünya genelindeki sefer bildirimlerinden Türkiye varışlı kayıtları seç.
import { isTargetVessel, isTurkishDestination } from "../shared/turkishPorts.ts";
import { recordVesselVisits } from "./vessel-visits.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";

const FLUSH_INTERVAL_MS = 10_000;
const STALE_MS = 3 * 60_000; // 3 dakika mesaj gelmezse bağlantıyı yenile

interface PendingVessel {
  mmsi: string;
  name?: string;
  imo?: string;
  call_sign?: string;
  ship_type?: number;
  dimension_a?: number;
  dimension_b?: number;
  destination?: string;
  eta: string | null;
  last_seen_at: string;
}

export const aisStats = {
  scope: "global-turkey",
  turkeyReports: 0,
  outsidePreviousRegion: 0,
  allReportsOutsideRegion: 0,
  missingPosition: 0,
  turkeyReportsMissingPosition: 0,
  removedFromView: 0,
  compression: null as boolean | null,
  connected: false,
  connectedAt: null as string | null,
  lastMessageAt: null as string | null,
  messagesSinceStart: 0,
  savedSinceStart: 0,
  reconnects: 0,
  lastError: null as string | null,
};

export const worldSubscription = {
  BoundingBoxes: [[[-90, -180], [90, 180]]],
  FilterMessageTypes: ["ShipStaticData"],
};

// Older feeds use lower-case keys. A missing fix is not proof of a local ship.
export function previousRegion(meta?: Record<string, unknown>) {
  const latitude = meta?.Latitude ?? meta?.latitude;
  const longitude = meta?.Longitude ?? meta?.longitude;
  const coordinate = (n: unknown) =>
    typeof n === "number" || (typeof n === "string" && n.trim()) ? Number(n) : NaN;
  const lat = coordinate(latitude), lon = coordinate(longitude);
  if (
    !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 ||
    (!lat && !lon)
  ) return "unknown";
  return lat < 35.5 || lat > 46.5 || lon < 25.5 || lon > 45 ? "outside" : "inside";
}

export class VoyageQueue {
  // null removes a former destination; never insert foreign traffic.
  pending = new Map<string, PendingVessel | null>();
  tracked = new Map<string, number>();
  busy = false;

  receive(msg: any, now = Date.now()) {
    const sd = msg?.Message?.ShipStaticData;
    if (!sd || sd.Valid === false || typeof sd.Destination !== "string") return;
    const mmsi = String(msg.MetaData?.MMSI_String || msg.MetaData?.MMSI || sd.UserID || "").trim();
    if (!/^[0-9]{9}$/.test(mmsi) || mmsi === "000000000") return;
    const rawTime = String(msg.MetaData?.time_utc ?? "").replace(/ \+0000 UTC$/, "Z").replace(" ", "T");
    const parsed = Date.parse(rawTime);
    const stamp = Number.isFinite(parsed) && parsed <= now + 60000 ? parsed : now;
    if (stamp < (this.tracked.get(mmsi) ?? 0) || stamp < now - 7 * 86400000) return;
    const region = previousRegion(msg.MetaData);
    if (region === "outside") aisStats.allReportsOutsideRegion++;
    if (region === "unknown") aisStats.missingPosition++;
    const destination = sd.Destination.replace(/[@\x00 ]+$/g, "").trim();
    const name = String(sd.Name || msg.MetaData?.ShipName || "").replace(/[@\x00 ]+$/g, "").trim();
    const { A, B } = sd.Dimension ?? {};
    const dimensions = Number.isInteger(A) && A > 0 && Number.isInteger(B) && B > 0
      ? { dimension_a: A, dimension_b: B } : {};
    if (!isTargetVessel({ destination, name, imo: String(sd.ImoNumber), ship_type: sd.Type, ...dimensions })) {
      if (this.tracked.delete(mmsi)) this.pending.set(mmsi, null);
      return;
    }
    const row: PendingVessel = {
      ...this.pending.get(mmsi),
      ...dimensions,
      mmsi,
      destination,
      last_seen_at: new Date(stamp).toISOString(),
      eta: sd.Eta ? JSON.stringify(sd.Eta) : null,
    };
    if (name) row.name = name;
    if (/^[1-9]\d{6}$/.test(String(sd.ImoNumber))) row.imo = String(sd.ImoNumber);
    if (typeof sd.CallSign === "string" && sd.CallSign.trim()) row.call_sign = sd.CallSign.trim();
    if (Number.isInteger(sd.Type) && sd.Type > 0) row.ship_type = sd.Type;
    this.tracked.set(mmsi, stamp);
    this.pending.set(mmsi, row);
    aisStats.turkeyReports++;
    if (region === "outside") aisStats.outsidePreviousRegion++;
    if (region === "unknown") aisStats.turkeyReportsMissingPosition++;
  }

  async flush(db: SupabaseClient, onSaved?: (rows: PendingVessel[]) => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    try {
      // Group by columns so absent fields don't overwrite a previously known IMO.
      const groups = new Map<string, string[]>();
      for (const [id, row] of this.pending) {
        const key = row ? Object.keys(row).sort().join(",") : "";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(id);
      }
      const batch = new Map(this.pending);
      this.pending.clear();
      for (const [key, ids] of groups) {
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          try {
            const chunkRows = key ? chunk.map((id) => batch.get(id)!) : [];
            const { error } = key
              ? await db.from("vessels").upsert(chunkRows, { onConflict: "mmsi" })
              : await db.from("vessels").update({ destination: null, eta: null }).in("mmsi", chunk);
            if (error) throw new Error(error.message);
            if (key) {
              aisStats.savedSinceStart += chunk.length;
              if (onSaved) await onSaved(chunkRows).catch((e) => console.warn("[visits]", e));
            } else {
              aisStats.removedFromView += chunk.length;
            }
          } catch (e) {
            aisStats.lastError = "DB: " + String(e);
            console.error("[ais]", aisStats.lastError);
            for (const id of chunk) if (!this.pending.has(id)) this.pending.set(id, batch.get(id)!);
          }
        }
      }
      const cutoff = Date.now() - 7 * 86400000;
      for (const [id, time] of this.tracked) if (time < cutoff) this.tracked.delete(id);
    } finally {
      this.busy = false;
    }
  }
}

export function startAisCollector(supabase: SupabaseClient, apiKey: string) {
  const queue = new VoyageQueue();
  let ws: WebSocket | null = null;
  let backoffMs = 5_000;
  let lastMessage = Date.now();

  // Seed only former Türkiye targets so a changed voyage disappears after a restart too.
  const restore = async () => {
    let cursor = "";
    for (;;) {
      const { data, error } = await supabase.from("vessels").select("mmsi,destination,last_seen_at")
        .not("destination", "is", null).gt("mmsi", cursor).order("mmsi").limit(1000);
      if (error) throw new Error(error.message);
      for (const v of data ?? []) {
        if (isTurkishDestination(v.destination)) queue.tracked.set(v.mmsi, Date.parse(v.last_seen_at) || 0);
      }
      if (!data || data.length < 1000) break;
      cursor = data[data.length - 1].mmsi;
    }
  };

  const handle = (raw: string) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg?.error) {
      aisStats.lastError = String(msg.error);
      console.error("[ais]", aisStats.lastError);
      return;
    }
    if (msg?.MessageType === "SubscriptionConfirmation") {
      aisStats.compression = msg.Message?.CompressionEnabled === true;
      return;
    }
    if (!msg?.Message?.ShipStaticData) return;
    aisStats.messagesSinceStart++;
    lastMessage = Date.now();
    aisStats.lastMessageAt = new Date(lastMessage).toISOString();
    queue.receive(msg, lastMessage);
  };

  const connect = () => {
    console.log("[ais] bağlanıyor...");
    try {
      ws = new WebSocket("wss://stream.aisstream.io/v0/stream");
    } catch (e) {
      aisStats.lastError = String(e);
      scheduleReconnect();
      return;
    }
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws!.send(JSON.stringify({
        APIKey: apiKey,
        ...worldSubscription,
      }));
      aisStats.connected = true;
      aisStats.connectedAt = new Date().toISOString();
      lastMessage = Date.now();
      backoffMs = 5_000;
      console.log("[ais] bağlandı");
    };
    ws.onmessage = (ev) => {
      const d = ev.data;
      handle(typeof d === "string" ? d : new TextDecoder().decode(new Uint8Array(d as ArrayBuffer)));
    };
    ws.onerror = (e) => {
      aisStats.lastError = (e as ErrorEvent)?.message || "websocket hatası";
    };
    ws.onclose = () => {
      aisStats.connected = false;
      console.warn("[ais] bağlantı kapandı");
      scheduleReconnect();
    };
  };

  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    aisStats.reconnects++;
    const wait = backoffMs;
    backoffMs = Math.min(backoffMs * 2, 5 * 60_000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, wait);
  };

  setInterval(() => {
    queue.flush(supabase, (rows) => recordVesselVisits(supabase, rows)).catch((e) =>
      console.error("[ais] flush:", e)
    );
    if (aisStats.connected && Date.now() - lastMessage > STALE_MS) {
      console.warn("[ais] uzun süredir mesaj yok, bağlantı yenileniyor");
      try {
        ws?.close();
      } catch { /* yok say */ }
    }
  }, FLUSH_INTERVAL_MS);

  restore().catch((e) => {
    aisStats.lastError = String(e);
    console.error("[ais] restore", e);
  }).finally(connect);
}
