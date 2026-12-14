import { isTargetVessel } from "../../shared/turkishPorts.ts";
import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (/[",\n\r;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export default (async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(url, key);

  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const cols = "mmsi,imo,name,call_sign,ship_type_name,flag,ship_type,dimension_a,dimension_b,destination,eta,owner,manager,doc_company,owner_country,company_website,emails,enrichment_status,enriched_at,first_seen_at,last_seen_at";

  const PAGE = 1000;
  let all: any[] = [];
  for (let p = 0; p < 50; p++) {
    const { data, error } = await supabase
      .from("vessels")
      .select(cols)
      .gte("enriched_at", since)
      .not("owner", "is", null)
      .not("company_website", "is", null)
      .order("enriched_at", { ascending: false })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) return new Response(error.message, { status: 500, headers: cors });
    if (!data?.length) break;
    all = all.concat(data);
    if (data.length < PAGE) break;
  }

  const headers = [
    "mmsi","imo","vessel_name","call_sign","ship_type","flag","destination","eta",
    "owner","manager","doc_company","owner_country","company_website",
    "email","first_name","last_name","position","email_type","confidence",
    "enrichment_status","enriched_at","first_seen_at","last_seen_at",
  ];
  const rows: string[] = [headers.join(",")];
  for (const v of all) {
    if(!isTargetVessel(v))continue;
    const emails = Array.isArray(v.emails) ? v.emails : [];
    if (emails.length === 0) continue;
    for (const e of emails) {
      if (!e?.value) continue;
      rows.push([
        v.mmsi, v.imo, v.name, v.call_sign, v.ship_type_name, v.flag, v.destination, v.eta,
        v.owner, v.manager, v.doc_company, v.owner_country, v.company_website,
        e.value, e.first_name, e.last_name, e.position, e.type, e.confidence,
        v.enrichment_status, v.enriched_at, v.first_seen_at, v.last_seen_at,
      ].map(csvEscape).join(","));
    }
  }

  return new Response("\uFEFF" + rows.join("\n"), {
    headers: {
      ...cors,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="firma_bilgileri_son3ay.csv"',
    },
  });
});
