import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { isTargetVessel } from "../shared/turkishPorts.ts";

type Binding = {
  mmsi: { value: string };
  imo: { value: string };
  ship: { value: string };
  label?: { value: string };
};
const retryAfter = new Map<string, number>();
let pausedUntil = 0;
const day = 86_400_000;

export async function lookup(ids: string[]): Promise<Binding[]> {
  if (!ids.length || ids.some((id) => !/^[1-9]\d{8}$/.test(id))) return [];
  const query = `SELECT DISTINCT ?mmsi ?ship ?imo ?label WHERE {
    VALUES ?mmsi { ${ids.map((id) => '"' + id + '"').join(" ")} }
    ?ship wdt:P587 ?mmsi; p:P587 ?claim; wdt:P458 ?imo.
    ?claim ps:P587 ?mmsi; a wikibase:BestRank.
    FILTER NOT EXISTS { ?claim pq:P582 ?end }
    OPTIONAL { ?ship rdfs:label ?label FILTER(lang(?label)="en") }
  }`;
  const res = await fetch(
    "https://query.wikidata.org/sparql?format=json&query=" +
      encodeURIComponent(query),
    {
      headers: {
        "User-Agent": "MaritimeTracker/1.0 (https://tracker.sbmship.com)",
        Accept: "application/sparql-results+json",
      },
      signal: AbortSignal.timeout(20000),
    },
  );
  if (res.status === 429) {
    const wait = res.headers.get("retry-after") ?? "";
    const until = /^\d+$/.test(wait)
      ? Date.now() + Number(wait) * 1000
      : Date.parse(wait);
    pausedUntil = Math.max(Date.now() + 30 * 60_000, until || 0);
  }
  if (!res.ok) throw new Error("Wikidata HTTP " + res.status);
  return (await res.json()).results.bindings;
}

export function matchImo(mmsi: string, name: string | null, rows: Binding[]) {
  const matches = rows.filter((r) => r.mmsi.value === mmsi);
  if (matches.length !== 1) return null;
  const { imo, label } = matches[0];
  const normalize = (s: string) =>
    s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (name?.trim() && (!label || normalize(name) !== normalize(label.value))) {
    return null;
  }
  const n = imo.value;
  if (!/^[1-9]\d{6}$/.test(n)) return null;
  const sum = [...n.slice(0, 6)].reduce(
    (s, d, i) => s + Number(d) * (7 - i),
    0,
  );
  return sum % 10 === Number(n[6]) ? n : null;
}

export async function resolveMissingImos(db: SupabaseClient) {
  const now = Date.now();
  if (now < pausedUntil) {
    return { pausedUntil: new Date(pausedUntil).toISOString() };
  }
  for (const [key, until] of retryAfter) {
    if (until <= now) retryAfter.delete(key);
  }
  const batch = [];
  for (let start = 0; batch.length < 25; start += 500) {
    const { data, error } = await db.from("vessels")
      .select("mmsi,name,imo,destination,ship_type,dimension_a,dimension_b")
      .or('imo.is.null,imo.eq.0,imo.eq.0000000,imo.eq.""')
      .not("destination", "is", null).order("mmsi").range(start, start + 499);
    if (error) throw new Error(error.message);
    for (const v of data ?? []) {
      if (
        /^[1-9]\d{8}$/.test(v.mmsi) && !retryAfter.has(v.mmsi) &&
        isTargetVessel(v)
      ) batch.push(v);
      if (batch.length === 25) break;
    }
    if (!data || data.length < 500) break;
  }
  const rows = await lookup(batch.map((v) => v.mmsi));
  let saved = 0;
  for (const v of batch) {
    const imo = matchImo(v.mmsi, v.name, rows);
    if (!imo) {
      retryAfter.set(v.mmsi, now + day);
      continue;
    }
    // AIS sorgu sırasında IMO veya gemi adını güncellediyse eski eşleşmeyi yazma.
    let q = db.from("vessels").update({ imo }).eq("mmsi", v.mmsi);
    q = v.imo === null ? q.is("imo", null) : q.eq("imo", v.imo);
    q = v.name === null ? q.is("name", null) : q.eq("name", v.name);
    const { data, error } = await q.select("mmsi");
    if (error) throw new Error(error.message);
    saved += data?.length ?? 0;
  }
  return { checked: batch.length, saved };
}
