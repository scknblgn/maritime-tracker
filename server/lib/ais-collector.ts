// AIS toplayıcı: AISStream'e sürekli bağlı kalır, Türkiye ve çevre denizlerdeki
// gemileri her 10 saniyede bir veritabanına yazar. Bağlantı koparsa artan
// beklemeyle yeniden bağlanır. (Supabase'deki "dakikada bir 50 sn" yönteminin yerine.)

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";

const TURKEY_BBOX: [[number, number], [number, number]] = [[35.5, 25.5], [46.5, 45.0]];
const FLUSH_INTERVAL_MS = 10_000;
const STALE_MS = 3 * 60_000; // 3 dakika mesaj gelmezse bağlantıyı yenile

interface PendingVessel {
  mmsi: string;
  name?: string;
  imo?: string;
  call_sign?: string;
  ship_type?: number;
  destination?: string;
  eta?: string;
  last_seen_at: string;
}

export const aisStats = {
  connected: false,
  connectedAt: null as string | null,
  lastMessageAt: null as string | null,
  messagesSinceStart: 0,
  savedSinceStart: 0,
  reconnects: 0,
  lastError: null as string | null,
};

export function startAisCollector(supabase: SupabaseClient, apiKey: string) {
  const pending = new Map<string, PendingVessel>();
  let ws: WebSocket | null = null;
  let backoffMs = 5_000;
  let lastMessage = Date.now();

  const flush = async () => {
    if (pending.size === 0) return;
    const items = Array.from(pending.values());
    pending.clear();
    const { error } = await supabase.from("vessels").upsert(items, { onConflict: "mmsi" });
    if (error) {
      aisStats.lastError = `DB: ${error.message}`;
      console.error("[ais] kayıt hatası:", error.message);
      // Kaybetmemek için geri koy (yenileri öncelikli)
      for (const it of items) if (!pending.has(it.mmsi)) pending.set(it.mmsi, it);
      return;
    }
    aisStats.savedSinceStart += items.length;
  };

  const handle = (raw: string) => {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg?.error) {
      aisStats.lastError = String(msg.error);
      console.error("[ais] sunucu hatası:", msg.error);
      return;
    }
    aisStats.messagesSinceStart++;
    lastMessage = Date.now();
    aisStats.lastMessageAt = new Date().toISOString();

    const mmsi = msg.MetaData?.MMSI_String || String(msg.MetaData?.MMSI || "");
    if (!mmsi) return;
    const existing: PendingVessel = pending.get(mmsi) ?? { mmsi, last_seen_at: new Date().toISOString() };
    const name = msg.MetaData?.ShipName?.trim();
    if (name) existing.name = name;
    existing.last_seen_at = msg.MetaData?.time_utc
      ? new Date(msg.MetaData.time_utc).toISOString()
      : new Date().toISOString();
    const sd = msg.Message?.ShipStaticData;
    if (sd) {
      if (sd.ImoNumber) existing.imo = String(sd.ImoNumber);
      if (sd.CallSign?.trim()) existing.call_sign = sd.CallSign.trim();
      if (typeof sd.Type === "number") existing.ship_type = sd.Type;
      if (sd.Destination?.trim()) existing.destination = sd.Destination.trim();
      if (sd.Eta) existing.eta = JSON.stringify(sd.Eta);
    }
    pending.set(mmsi, existing);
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
        APIkey: apiKey,
        BoundingBoxes: [TURKEY_BBOX],
        FilterMessageTypes: ["PositionReport", "ShipStaticData"],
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

  let reconnectTimer: number | undefined;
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
    flush().catch((e) => console.error("[ais] flush:", e));
    if (aisStats.connected && Date.now() - lastMessage > STALE_MS) {
      console.warn("[ais] uzun süredir mesaj yok, bağlantı yenileniyor");
      try {
        ws?.close();
      } catch { /* yok say */ }
    }
  }, FLUSH_INTERVAL_MS);

  connect();
}
