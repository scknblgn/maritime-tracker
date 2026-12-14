// EMSA THETIS-MRV açık veri CSV içe aktarıcısı ve IMO doğrulama yardımcısı.
// Resmi kaynak: https://mrv.emsa.europa.eu/#public

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";

export interface MrvVesselRow {
  imo: string;
  name?: string | null;
  ship_type?: string | null;
  flag?: string | null;
  doc_company: string;
  reporting_period?: number | null;
}

export function validImo(imo: string): boolean {
  const clean = imo.trim();
  return /^[1-9]\d{6}$/.test(clean) &&
    [...clean.slice(0, 6)].reduce(
      (sum, digit, i) => sum + Number(digit) * (7 - i),
      0,
    ) % 10 === Number(clean[6]);
}

function detectDelimiter(headerLine: string): "," | ";" | "\t" {
  const counts: Record<"," | ";" | "\t", number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === "," || ch === ";" || ch === "\t")) {
      counts[ch]++;
    }
  }
  if (counts["\t"] >= counts[","] && counts["\t"] >= counts[";"] && counts["\t"] > 0) return "\t";
  if (counts[";"] > counts[","]) return ";";
  return ",";
}

function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      // yoksay; \n satırı kapatır
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function normalizeHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const idx = headers.indexOf(cand);
    if (idx !== -1) return idx;
  }
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function parseMrvCsv(content: string): MrvVesselRow[] {
  const clean = content.replace(/^\uFEFF/, "");
  const firstBreak = clean.search(/\r?\n/);
  const firstLine = firstBreak === -1 ? clean : clean.slice(0, firstBreak);
  if (!firstLine.trim()) return [];

  const delimiter = detectDelimiter(firstLine);
  const matrix = parseDelimitedRows(clean, delimiter);
  if (matrix.length < 2) return [];

  const headers = matrix[0].map(normalizeHeader);
  const imoIdx = findColumnIndex(headers, ["imo number", "imo", "imo no"]);
  const companyIdx = findColumnIndex(headers, [
    "doc company",
    "company name",
    "company",
    "doc",
    "ism manager",
  ]);
  if (imoIdx === -1 || companyIdx === -1) return [];

  const nameIdx = findColumnIndex(headers, ["ship name", "vessel name", "name"]);
  const typeIdx = findColumnIndex(headers, ["ship type", "vessel type", "type"]);
  const flagIdx = findColumnIndex(headers, ["flag", "flag state", "port of registry"]);
  const periodIdx = findColumnIndex(headers, ["reporting period", "year", "period"]);

  const byImo = new Map<string, MrvVesselRow>();
  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    const imoRaw = (cols[imoIdx] ?? "").replace(/\D/g, "");
    if (!validImo(imoRaw)) continue;

    const docCompany = (cols[companyIdx] ?? "").trim();
    if (!docCompany || /^(unknown|none|n\/a|-)$/i.test(docCompany)) continue;

    const periodRaw = periodIdx !== -1 ? parseInt((cols[periodIdx] ?? "").replace(/\D/g, ""), 10) : NaN;
    const period = Number.isFinite(periodRaw) && periodRaw >= 2018 && periodRaw <= 2100 ? periodRaw : null;

    const prev = byImo.get(imoRaw);
    if (prev && (prev.reporting_period ?? 0) > (period ?? 0)) {
      continue;
    }

    byImo.set(imoRaw, {
      imo: imoRaw,
      name: nameIdx !== -1 ? (cols[nameIdx] || null) : null,
      ship_type: typeIdx !== -1 ? (cols[typeIdx] || null) : null,
      flag: flagIdx !== -1 ? (cols[flagIdx] || null) : null,
      doc_company: docCompany,
      reporting_period: period,
    });
  }

  return [...byImo.values()];
}

export async function importMrvRows(
  db: SupabaseClient,
  rows: MrvVesselRow[],
): Promise<{ totalParsed: number; imported: number }> {
  let imported = 0;
  const now = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((row) => ({
      ...row,
      imported_at: now,
    }));
    const { error } = await db.from("mrv_vessels").upsert(chunk, { onConflict: "imo" });
    if (error) throw new Error(`MRV verisi yazılamadı: ${error.message}`);
    imported += chunk.length;
  }
  return { totalParsed: rows.length, imported };
}

export async function lookupMrvVessel(
  db: SupabaseClient,
  imo: string,
): Promise<MrvVesselRow | null> {
  if (!validImo(imo)) return null;
  try {
    const { data, error } = await db
      .from("mrv_vessels")
      .select("imo, name, ship_type, flag, doc_company, reporting_period")
      .eq("imo", imo.trim())
      .maybeSingle();
    if (error || !data) return null;
    return data as MrvVesselRow;
  } catch {
    return null;
  }
}
