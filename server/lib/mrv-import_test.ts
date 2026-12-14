import { parseMrvCsv, parseMrvXlsx, validImo } from "./mrv-import.ts";

function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const cdEntries: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const dataBytes = enc.encode(file.content);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    chunks.push(local, dataBytes);
    cdEntries.push(cd);
    offset += local.length + dataBytes.length;
  }

  const cdSize = cdEntries.reduce((sum, b) => sum + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + eocd.length);
  let p = 0;
  for (const c of [...chunks, ...cdEntries, eocd]) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

Deno.test("validImo 7 haneli IMO kontrol hanesini doğrular", () => {
  if (!validImo("9359715")) throw new Error("9359715 geçerli IMO olmalı");
  if (validImo("9359716")) throw new Error("9359716 kontrol hanesi geçersiz");
  if (validImo("0000000") || validImo("123456")) throw new Error("Geçersiz format reddedilmeli");
});

Deno.test("parseMrvCsv virgül, noktalı virgül ve en yeni yılı doğru işler", () => {
  const csvComma = [
    '\uFEFF"IMO Number","Name","Ship type","Port of Registry","Company Name","Reporting Period"',
    '"9359715","M/V ATLAS","General cargo ship","Panama","Atlas Shipping Ltd, Greece","2023"',
    '"9359715","M/V ATLAS","General cargo ship","Malta","Atlas Technical Management","2024"',
    '"1234568","BAD IMO","Tanker","Liberia","Bad Co","2024"',
  ].join("\n");

  const rows = parseMrvCsv(csvComma);
  if (
    rows.length !== 1 ||
    rows[0].imo !== "9359715" ||
    rows[0].doc_company !== "Atlas Technical Management" ||
    rows[0].flag !== "Malta" ||
    rows[0].reporting_period !== 2024
  ) {
    throw new Error(`Virgül CSV sonucu hatalı: ${JSON.stringify(rows)}`);
  }

  const csvSemicolon = [
    "IMO;Ship Name;DOC Company;Reporting Period",
    "9359715;M/V BOSPHORUS;Bosphorus Denizcilik A.S.;2025",
  ].join("\n");

  const semiRows = parseMrvCsv(csvSemicolon);
  if (semiRows.length !== 1 || semiRows[0].doc_company !== "Bosphorus Denizcilik A.S.") {
    throw new Error(`Noktalı virgül CSV sonucu hatalı: ${JSON.stringify(semiRows)}`);
  }
});

Deno.test("parseMrvXlsx EMSA THETIS-MRV çok satırlı başlık ve inlineStr yapısını ayrıştırır", async () => {
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
  <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
    <sheetData>
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>Ship</t></is></c>
        <c r="G1" t="inlineStr"><is><t>Company</t></is></c>
      </row>
      <row r="2"/>
      <row r="3">
        <c r="A3" t="inlineStr"><is><t>IMO Number</t></is></c>
        <c r="B3" t="inlineStr"><is><t>Name</t></is></c>
        <c r="C3" t="inlineStr"><is><t>Ship type</t></is></c>
        <c r="D3" t="inlineStr"><is><t>Reporting Period</t></is></c>
        <c r="E3" t="inlineStr"><is><t>Port of Registry</t></is></c>
        <c r="G3" t="inlineStr"><is><t>IMO Number</t></is></c>
        <c r="H3" t="inlineStr"><is><t>Name</t></is></c>
      </row>
      <row r="4">
        <c r="A4" t="inlineStr"><is><t>9359715</t></is></c>
        <c r="B4" t="inlineStr"><is><t>M/V SERENA</t></is></c>
        <c r="C4" t="inlineStr"><is><t>Container ship</t></is></c>
        <c r="D4"><v>2025.0</v></c>
        <c r="E4" t="inlineStr"><is><t>MONROVIA</t></is></c>
        <c r="G4" t="inlineStr"><is><t>1535947</t></is></c>
        <c r="H4" t="inlineStr"><is><t>MSC SHIPMANAGEMENT LIMITED &amp; CO.</t></is></c>
      </row>
      <row r="5">
        <c r="A5" t="inlineStr"><is><t>1234568</t></is></c>
        <c r="B5" t="inlineStr"><is><t>BAD SHIP</t></is></c>
        <c r="D5"><v>2025.0</v></c>
        <c r="H5" t="inlineStr"><is><t>BAD CO</t></is></c>
      </row>
    </sheetData>
  </worksheet>`;

  const zip = buildStoredZip([{ name: "xl/worksheets/sheet1.xml", content: sheetXml }]);
  const rows = await parseMrvXlsx(zip);
  if (
    rows.length !== 1 ||
    rows[0].imo !== "9359715" ||
    rows[0].name !== "M/V SERENA" ||
    rows[0].ship_type !== "Container ship" ||
    rows[0].flag !== "MONROVIA" ||
    rows[0].reporting_period !== 2025 ||
    rows[0].doc_company !== "MSC SHIPMANAGEMENT LIMITED & CO."
  ) {
    throw new Error(`XLSX sonucu hatalı: ${JSON.stringify(rows)}`);
  }
});
