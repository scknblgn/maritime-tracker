import {
  buildWhatsappLink,
  buildWhatsappMessage,
  normalizeWhatsappNumber,
  OWN_WHATSAPP_DIGITS,
} from "../shared/whatsapp.ts";
import { extractWhatsappFromHtml } from "./website-crawler.ts";

Deno.test("normalizeWhatsappNumber URL, + ve 00 biçimlerini doğrular ve SB Marine numarasını dışlar", () => {
  if (normalizeWhatsappNumber("https://wa.me/905321234567") !== "+905321234567") {
    throw new Error("wa.me doğrulaması hatalı");
  }
  if (normalizeWhatsappNumber("https://api.whatsapp.com/send?phone=306941234567&text=hi") !== "+306941234567") {
    throw new Error("api.whatsapp.com doğrulaması hatalı");
  }
  if (normalizeWhatsappNumber("0044 20 7946 0958") !== "+442079460958") {
    throw new Error("00 önek doğrulaması hatalı");
  }
  if (normalizeWhatsappNumber("+90 (0) 532 111 22 33") !== "+905321112233") {
    throw new Error("(0) temizleme hatalı");
  }
  if (normalizeWhatsappNumber(`https://wa.me/${OWN_WHATSAPP_DIGITS}`) !== null) {
    throw new Error("SB Marine kendi numarası filtrelenmeli");
  }
  if (normalizeWhatsappNumber("0532 111 22 33") !== null) {
    throw new Error("Ülke kodu olmayan yerel numara reddedilmeli");
  }
  if (normalizeWhatsappNumber("12345") !== null || normalizeWhatsappNumber("+9999999999") !== null) {
    throw new Error("Geçersiz numaralar reddedilmeli");
  }
});

Deno.test("buildWhatsappMessage ve buildWhatsappLink Türkçe harfsiz hazır mesaj ve URL üretir", () => {
  const msg = buildWhatsappMessage({
    companyName: "TTS DENİZCİLİK A.Ş.",
    vesselName: "PİYALE PAŞA",
    imo: "9150274",
  });
  if (/[çğıöşüÇĞİÖŞÜ]/.test(msg)) {
    throw new Error(`Mesajda Türkçe harf kaldı: ${msg}`);
  }
  if (!msg.includes("Hello TTS DENIZCILIK A.S. Team,") || !msg.includes("PIYALE PASA (IMO 9150274)")) {
    throw new Error(`Mesaj içeriği hatalı: ${msg}`);
  }

  const href = buildWhatsappLink("+30 694 123 4567", {
    companyName: "Aegean Bulk",
    vesselName: "M/V AEGEAN",
    imo: "9359715",
  });
  if (!href || !href.startsWith("https://wa.me/306941234567?text=")) {
    throw new Error(`wa.me linki hatalı: ${href}`);
  }
});

Deno.test("extractWhatsappFromHtml sayfa içindeki WhatsApp linkini ve metnini yakalar", () => {
  const htmlWithLink = `
    <a href="https://wa.me/905325430475">Ignore own</a>
    <a href="https://api.whatsapp.com/send?phone=905334445566">Chat</a>
  `;
  if (extractWhatsappFromHtml(htmlWithLink) !== "+905334445566") {
    throw new Error("Linkten WhatsApp çıkarılamadı");
  }

  const htmlWithText = `<p>24/7 Duty &amp; WhatsApp: +30 210 459 1234</p>`;
  if (extractWhatsappFromHtml(htmlWithText) !== "+302104591234") {
    throw new Error("Metinden WhatsApp çıkarılamadı");
  }
});
