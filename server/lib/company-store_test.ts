import {
  extractDomain,
  isBlockedDirectoryHost,
  mergeCompanyEmails,
  normalizeCompanyName,
  normalizeWebsiteUrl,
} from "./company-store.ts";

Deno.test("normalizeCompanyName Türkçe karakterleri ve hukuki ekleri temizler", () => {
  const cases: Array<[string, string]> = [
    ["Bosphorus Denizcilik San. ve Tic. A.Ş.", "BOSPHORUS DENIZCILIK"],
    ["Atlas Ship Management Ltd.", "ATLAS SHIP MANAGEMENT"],
    ["AEGEAN MARITIME LIMITED", "AEGEAN MARITIME"],
    ["Marmara Gemi İşletmeciliği Ltd. Şti.", "MARMARA GEMI ISLETMECILIGI"],
    ["Nordic Tankers GmbH & Co. KG", "NORDIC TANKERS"],
    ["ABC Ltd.", "ABC"],
  ];
  for (const [input, expected] of cases) {
    const actual = normalizeCompanyName(input);
    if (actual !== expected) {
      throw new Error(`Beklenen '${expected}', gelen '${actual}' (${input})`);
    }
  }
});

Deno.test("normalizeWebsiteUrl toplayıcı ve sosyal ağ sitelerini reddeder", () => {
  if (normalizeWebsiteUrl("https://www.marinetraffic.com/en/ais/details/123") !== null) {
    throw new Error("marinetraffic engellenmeli");
  }
  if (normalizeWebsiteUrl("https://www.linkedin.com/company/atlas") !== null) {
    throw new Error("linkedin engellenmeli");
  }
  if (!isBlockedDirectoryHost("vesselfinder.com")) {
    throw new Error("vesselfinder bloklu olmalı");
  }
  const clean = normalizeWebsiteUrl("atlasshipping.com/contact");
  if (clean !== "https://atlasshipping.com") {
    throw new Error(`Beklenen 'https://atlasshipping.com', gelen '${clean}'`);
  }
});

Deno.test("extractDomain ve mergeCompanyEmails tekilleştirme ve sıralama yapar", () => {
  if (extractDomain("https://www.bosphorus.com.tr/iletisim") !== "bosphorus.com.tr") {
    throw new Error("URL domain çıkarımı hatalı");
  }
  if (extractDomain("buying@atlasship.com") !== "atlasship.com") {
    throw new Error("E-posta domain çıkarımı hatalı");
  }
  const merged = mergeCompanyEmails(
    "Atlas Shipping",
    [
      { value: "INFO@atlasship.com", type: "Genel iletişim" },
      { value: "hr@atlasship.com", type: "Genel iletişim" },
    ],
    [
      { value: "purchasing@atlasship.com", type: "Satın alma", verified_mx: true },
      { value: "info@atlasship.com", source: "https://atlasship.com/contact" },
    ],
  );
  if (
    merged.length !== 2 ||
    merged[0].value !== "purchasing@atlasship.com" ||
    merged[1].value !== "info@atlasship.com" ||
    merged[1].source !== "https://atlasship.com/contact"
  ) {
    throw new Error(`Birleştirme/sıralama hatalı: ${JSON.stringify(merged)}`);
  }
});
