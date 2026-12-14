import { buildOutreachEmail, OUTREACH_BRAND } from "../shared/outreachTemplate.ts";

Deno.test("OUTREACH_BRAND WhatsApp linki ve görsel URL'leri doğru biçimdedir", () => {
  if (OUTREACH_BRAND.fromName !== "SBMarine Istanbul") {
    throw new Error(`Beklenmeyen fromName: ${OUTREACH_BRAND.fromName}`);
  }
  if (
    OUTREACH_BRAND.fromEmail !== "seckin@sbmship.com" ||
    OUTREACH_BRAND.replyTo !== "seckin@sbmship.com" ||
    OUTREACH_BRAND.signatureEmail !== "s.bilgin@sbmarine.tr"
  ) {
    throw new Error("Gönderici / yanıt / imza e-posta ayarları hatalı");
  }
  if (OUTREACH_BRAND.whatsappUrl !== "https://wa.me/905325430475") {
    throw new Error(`Beklenmeyen WhatsApp URL: ${OUTREACH_BRAND.whatsappUrl}`);
  }
  if (
    !OUTREACH_BRAND.supplyImageUrl.endsWith("/email-assets/supply.jpg") ||
    !OUTREACH_BRAND.safetyImageUrl.endsWith("/email-assets/safety.jpg") ||
    !OUTREACH_BRAND.repairImageUrl.endsWith("/email-assets/repair.jpg")
  ) {
    throw new Error("Görsel URL'leri eksik veya hatalı");
  }
});

Deno.test("buildOutreachEmail yeni şablonu üretir ve HTML kaçışı yapar", () => {
  const built = buildOutreachEmail({
    vessel_name: 'M/V <script>alert(1)</script> OCEAN',
    imo: "8821814",
    recipient_company: "Blue Bay & Co",
    unsubscribe_url: "https://tracker.sbmship.com/functions/v1/unsubscribe?e=a&t=b",
  });

  if (!built.subject.includes("IMO 8821814")) {
    throw new Error(`Konuda IMO eksik: ${built.subject}`);
  }
  if (!built.text.includes("bound for Turkish ports") || !built.html.includes("bound for Turkish ports")) {
    throw new Error("Metin 'bound for Turkish ports' içermeli");
  }
  if (built.html.includes("<script>")) {
    throw new Error("HTML içinde kaçış yapılmamış <script> var");
  }
  if (!built.html.includes("Dear <strong>Blue Bay &amp; Co</strong> Team,")) {
    throw new Error("Dear selamlamasında firma adı kalın değil");
  }
  for (const needle of [
    "supply.jpg",
    "safety.jpg",
    "repair.jpg",
    "https://wa.me/905325430475",
    "wa.me/905325430475",
    "unsubscribe?e=a&amp;t=b",
    '<strong style="color:#b91c1c;">Technical Ship Supply:</strong>',
    '<strong style="color:#b91c1c;">Navigation &amp; Marine Electronics:</strong>',
    "Gyro compass overhaul/service",
    '<strong style="color:#b91c1c;">Gas Calibration, ODME &amp; BWTS:</strong>',
    "UTI &amp; pressure/temp gauge calibration",
    "Technical Supply",
    "Safety &amp; Calibration",
    "Repairs &amp; Spares",
    "mailto:s.bilgin@sbmarine.tr",
    "s.bilgin@sbmarine.tr",
  ]) {
    if (!built.html.includes(needle)) {
      throw new Error(`HTML çıktısında eksik: ${needle}`);
    }
  }
  if (!built.text.includes("Navigation & Marine Electronics:") || !built.text.includes("Gas Calibration, ODME & BWTS:") || !built.text.includes("Email: s.bilgin@sbmarine.tr")) {
    throw new Error("Düz metinde beklenen hizmet veya imza e-postası eksik");
  }
  if (/provisions/i.test(`${built.subject}\n${built.text}\n${built.html}`)) {
    throw new Error("Mail içeriğinde provisions geçmemeli!");
  }
});

Deno.test("buildOutreachEmail mail içeriğinde hiçbir Türkçe karakter bırakmaz", () => {
  const built = buildOutreachEmail({
    vessel_name: "PİYALE PAŞA",
    imo: "9150274",
    recipient_company: "TTS DENİZCİLİK A.Ş.",
    recipient_first_name: "Şükrü",
    unsubscribe_url: "https://tracker.sbmship.com/functions/v1/unsubscribe?e=a&t=b",
  });

  const combined = `${built.subject}\n${built.text}\n${built.html}`;
  if (/[çğıöşüÇĞİÖŞÜ]/.test(combined)) {
    throw new Error("Mail içeriğinde Türkçe karakter kaldı!");
  }
  for (const expected of [
    "Seckin BILGIN",
    "SB Marine Gemi Tedarik Ve Dis Tic. San. A.S.",
    "Evliya Celebi Mah. Genc Osman Cad. No: 45/28, Tuzla - Istanbul / Turkiye",
    "PIYALE PASA",
    "Dear Sukru,",
  ]) {
    if (!built.html.includes(expected) || !built.text.includes(expected)) {
      throw new Error(`Beklenen ASCII metin eksik: ${expected}`);
    }
  }
});
