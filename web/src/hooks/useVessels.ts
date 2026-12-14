import { isTargetVessel } from "@/lib/turkishPorts";
import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { getShipTypeName } from "@/lib/shipTypes";

type VesselRow = Database["public"]["Tables"]["vessels"]["Row"];

export interface VesselEmail {
  source?: string;
  company?: string;
  value: string;
  type?: string;
  confidence?: number;
  verified_mx?: boolean;
  first_name?: string;
  last_name?: string;
  position?: string;
}

export interface TrackedVessel {
  mmsi: string;
  name: string;
  imo: string;
  callSign: string;
  type: number;
  latitude: number;
  longitude: number;
  cog: number;
  sog: number;
  heading: number;
  destination: string;
  eta: string;
  lastUpdate: string;
  shipType: string;
  // Enrichment
  owner?: string | null;
  manager?: string | null;
  docCompany?: string | null;
  ownerCountry?: string | null;
  companyWebsite?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  emails?: VesselEmail[] | null;
  enrichmentStatus?: string | null;
  enrichmentError?: string | null;
  enrichedAt?: string | null;
}

export type ConnectionStatus = "idle" | "collecting" | "done" | "error";

// AIS verisi artık sunucuda 7/24 toplanıyor. Bu sayfa sadece veritabanını okur
// ve dakikada bir kendini yeniler.
const AUTO_REFRESH_MS = 60_000;

function formatEta(eta: string | null): string {
  if (!eta) return "—";
  if (!eta.startsWith("{")) return eta;
  try {
    const parsed = JSON.parse(eta);
    if (!parsed.Day) return "—";
    const m = String(parsed.Month || 0).padStart(2, "0");
    const d = String(parsed.Day || 0).padStart(2, "0");
    const h = String(parsed.Hour || 0).padStart(2, "0");
    const min = String(parsed.Minute || 0).padStart(2, "0");
    return `${d}/${m} ${h}:${min}`;
  } catch {
    return eta;
  }
}

function mapVessel(v: VesselRow): TrackedVessel {
  return {
    mmsi: v.mmsi || "",
    name: v.name || "",
    imo: v.imo || "",
    callSign: v.call_sign || "",
    type: v.ship_type || 0,
    latitude: 0,
    longitude: 0,
    cog: 0,
    sog: 0,
    heading: 0,
    destination: v.destination || "",
    eta: formatEta(v.eta),
    lastUpdate: v.last_seen_at || "",
    shipType: getShipTypeName(v.ship_type),
    owner: v.owner ?? null,
    manager: v.manager ?? null,
    docCompany: v.doc_company ?? null,
    ownerCountry: v.owner_country ?? null,
    companyWebsite: v.company_website ?? null,
    companyPhone: v.company_phone ?? null,
    companyAddress: v.company_address ?? null,
    emails: Array.isArray(v.emails) ? (v.emails as unknown as VesselEmail[]) : null,
    enrichmentStatus: v.enrichment_status ?? null,
    enrichmentError: v.enrichment_error ?? null,
    enrichedAt: v.enriched_at ?? null,
  };
}

export function useVessels() {
  const [vessels, setVessels] = useState<TrackedVessel[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [updated, setUpdated] = useState<Date>();
  const [loading, setLoading] = useState(true);

  const fetchVessels = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    // PostgREST tek istekte en fazla 1000 satır döner, sayfalı çekiyoruz
    const PAGE = 1000;
    const MAX_PAGES = 20;
    let all: VesselRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE;
      const { data, error } = await supabase
        .from("vessels")
        .select("*")
        .order("last_seen_at", { ascending: false }).order("mmsi")
        .range(from, from + PAGE - 1);
      if (error || !Array.isArray(data)) {
        setStatus("error");
        console.error("Vessels fetch error:", error);
        setLoading(false);
        return false;
      }
      if (!data || data.length === 0) break;
      all = all.concat(data as VesselRow[]);
      if (data.length < PAGE) break;
    }

    const mapped = all.filter(isTargetVessel).map(mapVessel);
    setVessels(mapped);
    setUpdated(new Date());
    setStatus("done");
    setLoading(false);
    return true;
  }, []);

  // "Şimdi Tara": sunucudaki toplayıcının son verisini hemen çeker.
  const startCollection = useCallback(async () => {
    setStatus("collecting");
    const ok = await fetchVessels(true);
    setStatus(ok ? "done" : "error");
  }, [fetchVessels]);

  useEffect(() => {
    fetchVessels();
    const t = setInterval(() => fetchVessels(true), AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [fetchVessels]);

  return {vessels, status, updated, loading, startCollection};
}
