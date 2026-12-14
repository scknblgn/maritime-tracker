import { buildOutreachEmail, OUTREACH_BRAND } from "../shared/outreachTemplate.ts";

Deno.test("OUTREACH_BRAND WhatsApp linki ve görsel URL'leri doğru biçimdedir", () => {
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
  for (const needle of ["supply.jpg", "safety.jpg", "repair.jpg", "https://wa.me/905325430475", "wa.me/905325430475", "unsubscribe?e=a&amp;t=b"]) {
    if (!built.html.includes(needle)) {
      throw new Error(`HTML çıktısında eksik: ${needle}`);
    }
  }
});
