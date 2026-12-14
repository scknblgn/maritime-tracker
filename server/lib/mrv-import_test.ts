import { parseMrvCsv, validImo } from "./mrv-import.ts";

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
