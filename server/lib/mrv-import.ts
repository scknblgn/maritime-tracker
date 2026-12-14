// EMSA THETIS-MRV açık veri (XLSX / CSV) içe aktarıcısı, aylık otomatik eşitleme ve IMO doğrulama yardımcısı.
// Resmi kaynak: https://mrv.emsa.europa.eu/#public

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { getSetting, saveSetting } from "./settings.ts";

export interface MrvVesselRow {
  imo: string;
  name?: string | null;
  ship_type?: string | null;
  flag?: string | null;
  doc_company: string;
  reporting_period?: number | null;
}

export interface MrvSyncResult {
  skipped: boolean;
  reason?: string;
  version: string | null;
  totalParsed?: number;
  imported?: number;
  existingCount?: number;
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
    const idx = headers.findIndex((h) => (h ?? "").includes(cand));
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

// ---- EMSA THETIS-MRV XLSX ayrıştırıcı ve aylık otomatik güncelleme ----

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  dataOffset: number;
}

function parseZipEntries(zipBytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();

  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBytes.length - 65558);
  for (let i = zipBytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Geçersiz XLSX/ZIP dosyası (EOCD bulunamadı).");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map<string, ZipEntry>();

  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= zipBytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(zipBytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > zipBytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
    if (dataOffset + compressedSize > zipBytes.length) continue;

    entries.set(name, { name, method, compressedSize, dataOffset });
  }

  return entries;
}

function openZipEntryTextStream(zipBytes: Uint8Array, entry: ZipEntry): ReadableStream<string> {
  const slice = zipBytes.slice(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  const rawStream = new Blob([slice as BlobPart]).stream();
  const byteStream = entry.method === 0
    ? rawStream
    : entry.method === 8
    ? rawStream.pipeThrough(
      new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>,
    )
    : (() => {
      throw new Error(`Desteklenmeyen ZIP sıkıştırma yöntemi: ${entry.method}`);
    })();
  return byteStream.pipeThrough(new TextDecoderStream());
}

async function readZipEntryText(zipBytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const reader = openZipEntryTextStream(zipBytes, entry).getReader();
  const chunks: string[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return chunks.join("");
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, code: string) => {
    switch (code) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        if (code.startsWith("#x")) {
          const n = parseInt(code.slice(2), 16);
          return Number.isFinite(n) ? String.fromCodePoint(n) : m;
        }
        if (code.startsWith("#")) {
          const n = parseInt(code.slice(1), 10);
          return Number.isFinite(n) ? String.fromCodePoint(n) : m;
        }
        return m;
    }
  });
}

function colRefToIndex(ref: string): number {
  let idx = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    } else {
      break;
    }
  }
  return idx - 1;
}

function extractTagText(xml: string, tagName: string): string {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, "g");
  const parts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    parts.push(decodeXmlEntities(match[1]));
  }
  return parts.join("");
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<(?:[\w-]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?si>/g;
  let match: RegExpExecArray | null;
  while ((match = siRe.exec(xml)) !== null) {
    out.push(extractTagText(match[1], "t"));
  }
  return out;
}

function parseWorksheetRowCells(rowXml: string, sharedStrings: string[]): string[] {
  const cells: string[] = [];
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let seqIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = cellRe.exec(rowXml)) !== null) {
    const attrs = match[1];
    const inner = match[2];
    const refMatch = attrs.match(/\br="([A-Za-z]+\d+)"/);
    const colIdx = refMatch ? colRefToIndex(refMatch[1]) : seqIdx;
    seqIdx = colIdx + 1;
    if (colIdx < 0) continue;

    const typeMatch = attrs.match(/\bt="([^"]+)"/);
    const cellType = typeMatch?.[1] ?? "";
    let val = "";
    if (cellType === "inlineStr") {
      val = extractTagText(inner, "t");
    } else if (cellType === "s") {
      const idx = parseInt(extractTagText(inner, "v"), 10);
      val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : "";
    } else if (cellType === "str") {
      val = extractTagText(inner, "v");
    } else {
      val = extractTagText(inner, "v") || extractTagText(inner, "t");
    }
    cells[colIdx] = val.trim();
  }
  return cells;
}

interface XlsxColumnMap {
  imoIdx: number;
  nameIdx: number;
  typeIdx: number;
  flagIdx: number;
  companyIdx: number;
  periodIdx: number;
}

function detectXlsxColumns(rawCells: string[], companySectionHint: number): XlsxColumnMap | null {
  const norm = Array.from(rawCells, (c) => normalizeHeader(c || ""));
  const imoIndices: number[] = [];
  norm.forEach((h, i) => {
    if (h === "imo number" || h === "imo" || h === "imo no") imoIndices.push(i);
  });
  if (imoIndices.length === 0) return null;

  const imoIdx = imoIndices[0];
  let companyIdx = findColumnIndex(norm, ["doc company", "company name", "ism manager"]);
  if (companyIdx === -1) {
    // EMSA XLSX dosyasında 1. satırda "Company", 3. satırda tekrarlanan "Name" sütunu olur
    const secondImo = imoIndices.find((i) => i > imoIdx) ?? -1;
    const minCompanyCol = companySectionHint >= 0 ? companySectionHint : secondImo;
    if (minCompanyCol >= 0) {
      companyIdx = norm.findIndex((h, i) => i >= minCompanyCol && (h === "name" || h.includes("company")));
    }
    if (companyIdx === -1) {
      const nameCols = norm.map((h, i) => (h === "name" ? i : -1)).filter((i) => i >= 0);
      if (nameCols.length >= 2) companyIdx = nameCols[1];
    }
  }
  if (companyIdx === -1) return null;

  let nameIdx = norm.findIndex(
    (h, i) => i < companyIdx && (h === "ship name" || h === "vessel name" || h === "name"),
  );
  if (nameIdx === -1) nameIdx = findColumnIndex(norm, ["ship name", "vessel name"]);

  const typeIdx = findColumnIndex(norm, ["ship type", "vessel type", "type"]);
  const flagIdx = findColumnIndex(norm, ["flag", "flag state", "port of registry"]);
  const periodIdx = findColumnIndex(norm, ["reporting period", "year", "period"]);
  return { imoIdx, nameIdx, typeIdx, flagIdx, companyIdx, periodIdx };
}

export async function parseMrvXlsx(zipBytes: Uint8Array): Promise<MrvVesselRow[]> {
  const entries = parseZipEntries(zipBytes);
  const ssEntry = entries.get("xl/sharedStrings.xml");
  const sharedStrings = ssEntry ? parseSharedStrings(await readZipEntryText(zipBytes, ssEntry)) : [];

  const sheetNames = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] ?? "0", 10);
      const nb = parseInt(b.match(/\d+/)?.[0] ?? "0", 10);
      return na - nb;
    });

  if (sheetNames.length === 0) {
    throw new Error("XLSX içinde çalışma sayfası bulunamadı.");
  }

  const byImo = new Map<string, MrvVesselRow>();

  for (const sheetName of sheetNames) {
    const entry = entries.get(sheetName)!;
    const reader = openZipEntryTextStream(zipBytes, entry).getReader();
    let buffer = "";
    let cols: XlsxColumnMap | null = null;
    let companySectionHint = -1;
    let headerScanRows = 0;

    const processRowXml = (rowXml: string) => {
      const cells = parseWorksheetRowCells(rowXml, sharedStrings);
      if (cells.length === 0) return;

      if (!cols) {
        headerScanRows++;
        for (let i = 0; i < cells.length; i++) {
          const h = normalizeHeader(cells[i] || "");
          if (h === "company" || h === "company details" || h === "doc company") {
            companySectionHint = i;
          }
        }
        const detected = detectXlsxColumns(cells, companySectionHint);
        if (detected) {
          cols = detected;
        }
        return;
      }

      const imoRaw = (cells[cols.imoIdx] ?? "").replace(/\D/g, "");
      if (!validImo(imoRaw)) return;

      const docCompany = (cells[cols.companyIdx] ?? "").trim();
      if (!docCompany || /^(unknown|none|n\/a|-)$/i.test(docCompany)) return;

      const periodStr = cols.periodIdx !== -1 ? (cells[cols.periodIdx] ?? "") : "";
      const periodNum = Math.trunc(Number(periodStr));
      const period = Number.isFinite(periodNum) && periodNum >= 2018 && periodNum <= 2100 ? periodNum : null;

      const prev = byImo.get(imoRaw);
      if (prev && (prev.reporting_period ?? 0) > (period ?? 0)) return;

      byImo.set(imoRaw, {
        imo: imoRaw,
        name: cols.nameIdx !== -1 ? (cells[cols.nameIdx] || null) : null,
        ship_type: cols.typeIdx !== -1 ? (cells[cols.typeIdx] || null) : null,
        flag: cols.flagIdx !== -1 ? (cells[cols.flagIdx] || null) : null,
        doc_company: docCompany,
        reporting_period: period,
      });
    };

    while (true) {
      const { done, value } = await reader.read();
      if (value) buffer += value;

      let endIdx: number;
      while ((endIdx = buffer.indexOf("</row>")) !== -1) {
        const startIdx = buffer.lastIndexOf("<row", endIdx);
        const rowXml = startIdx !== -1 ? buffer.slice(startIdx, endIdx + 6) : buffer.slice(0, endIdx + 6);
        buffer = buffer.slice(endIdx + 6);
        processRowXml(rowXml);
        if (!cols && headerScanRows > 25) break;
      }
      if ((!cols && headerScanRows > 25) || done) break;
    }
    await reader.cancel().catch(() => {});
  }

  return [...byImo.values()];
}

const EMSA_BASE = "https://mrv.emsa.europa.eu/api/public-emission-report";
const MRV_REFRESH_MS = 30 * 86_400_000;

interface EmsaDownloadableFile {
  reportingPeriod?: number;
  version?: number;
  generationDate?: string;
}

export async function syncMrvFromEmsa(
  db: SupabaseClient,
  options?: { force?: boolean },
): Promise<MrvSyncResult> {
  const { count } = await db.from("mrv_vessels").select("imo", { count: "exact", head: true });
  const existingCount = count ?? 0;
  const lastSyncAt = getSetting("MRV_LAST_SYNC_AT");
  const lastVersion = getSetting("MRV_LAST_SYNC_VERSION") ?? null;

  const listRes = await fetch(`${EMSA_BASE}/downloadable-files`, {
    signal: AbortSignal.timeout(30_000),
    headers: { Accept: "application/json" },
  });
  if (!listRes.ok) {
    throw new Error(`EMSA liste alınamadı (HTTP ${listRes.status})`);
  }

  const listJson = (await listRes.json()) as { results?: EmsaDownloadableFile[] };
  const validFiles = (listJson.results ?? []).filter(
    (r): r is { reportingPeriod: number; version: number; generationDate?: string } =>
      typeof r.reportingPeriod === "number" && typeof r.version === "number",
  );
  if (validFiles.length === 0) {
    throw new Error("EMSA yayınlanmış dosya listesi boş.");
  }

  validFiles.sort((a, b) => (b.reportingPeriod - a.reportingPeriod) || (b.version - a.version));
  const latest = validFiles[0];
  const versionKey = `${latest.reportingPeriod}-v${latest.version}`;

  if (!options?.force && existingCount > 0 && lastSyncAt) {
    const lastMs = Date.parse(lastSyncAt);
    if (Number.isFinite(lastMs) && Date.now() - lastMs < MRV_REFRESH_MS && lastVersion === versionKey) {
      return {
        skipped: true,
        reason: "güncel (30 gün dolmadı)",
        version: versionKey,
        existingCount,
      };
    }
  }

  const binUrl = `${EMSA_BASE}/reporting-period-document/binary/${latest.reportingPeriod}/${latest.version}`;
  const binRes = await fetch(binUrl, { signal: AbortSignal.timeout(120_000) });
  if (!binRes.ok) {
    throw new Error(`EMSA dosyası indirilemedi (HTTP ${binRes.status})`);
  }

  const zipBytes = new Uint8Array(await binRes.arrayBuffer());
  const rows = await parseMrvXlsx(zipBytes);
  if (rows.length === 0) {
    throw new Error("EMSA XLSX dosyasında geçerli IMO/şirket satırı bulunamadı.");
  }

  const res = await importMrvRows(db, rows);
  const now = new Date().toISOString();
  await saveSetting(db, "MRV_LAST_SYNC_VERSION", versionKey);
  await saveSetting(db, "MRV_LAST_SYNC_AT", now);

  return {
    skipped: false,
    version: versionKey,
    totalParsed: res.totalParsed,
    imported: res.imported,
  };
}
