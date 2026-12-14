// Şirket WhatsApp numarası doğrulama, biçimlendirme ve tek tıkla wa.me mesaj oluşturucu.

export const OWN_WHATSAPP_DIGITS = "905325430475";

export function stripTurkishChars(s: string): string {
  return s
    .replace(/ç/g, "c")
    .replace(/Ç/g, "C")
    .replace(/ğ/g, "g")
    .replace(/Ğ/g, "G")
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .replace(/ö/g, "o")
    .replace(/Ö/g, "O")
    .replace(/ş/g, "s")
    .replace(/Ş/g, "S")
    .replace(/ü/g, "u")
    .replace(/Ü/g, "U");
}

function looksSequentialOrRepeated(digits: string): boolean {
  if (/^(\d)\1+$/.test(digits)) return true;
  if (
    digits.includes("12345678") ||
    digits.includes("87654321") ||
    digits.includes("00000000")
  ) {
    return true;
  }
  return false;
}

export function normalizeWhatsappNumber(
  raw: string | null | undefined,
  options?: { fromWhatsappUrl?: boolean },
): string | null {
  if (!raw) return null;
  let text = String(raw).trim();
  if (!text) return null;

  const isWaUrl = /(?:wa\.me|whatsapp\.com|whatsapp:\/\/)/i.test(text);
  const fromWaUrl = options?.fromWhatsappUrl === true || isWaUrl;

  if (isWaUrl) {
    const queryMatch = text.match(/[?&]phone=([+\d%.\s()-]+)/i);
    if (queryMatch) {
      text = decodeURIComponent(queryMatch[1]);
    } else {
      const pathMatch = text.match(/wa\.me\/([+\d%.\s()-]+)/i);
      if (pathMatch) {
        text = decodeURIComponent(pathMatch[1]);
      }
    }
  }

  // (0) işaretli uluslararası biçim öneklerini temizle: +90 (0) 532... -> +90 532...
  text = text.replace(/\(\s*0\s*\)/g, "");
  const trimmed = text.trim();
  const hasIntlPrefix = trimmed.startsWith("+") || trimmed.startsWith("00");

  let digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  if (!digits || digits.startsWith("0")) {
    return null;
  }
  if (!fromWaUrl && !hasIntlPrefix && digits.length < 10) {
    return null;
  }
  if (digits.length < 8 || digits.length > 15) {
    return null;
  }
  if (looksSequentialOrRepeated(digits)) {
    return null;
  }
  if (digits === OWN_WHATSAPP_DIGITS) {
    return null;
  }

  return `+${digits}`;
}

export interface WhatsappMessageParams {
  companyName?: string | null;
  vesselName?: string | null;
  imo?: string | null;
  customIntro?: string | null;
}

export function buildWhatsappMessage(params: WhatsappMessageParams = {}): string {
  const company = stripTurkishChars(String(params.companyName ?? "").trim());
  const vessel = stripTurkishChars(String(params.vesselName ?? "").trim());
  const imo = String(params.imo ?? "").replace(/\D/g, "").trim();

  const greeting = company ? `Hello ${company} Team,` : "Hello,";

  if (params.customIntro?.trim()) {
    const custom = stripTurkishChars(params.customIntro.trim())
      .replace(/\{company\}/gi, company || "Team")
      .replace(/\{vessel\}/gi, vessel || "your vessel")
      .replace(/\{imo\}/gi, imo || "");
    return custom;
  }

  const serviceLine =
    "We are SBMarine Istanbul (Tuzla) - 24/7 technical ship supply, spares, LSA/FFE, navigation electronics (Gyro/GMDSS/VDR), gas calibration, ODME/BWTS & afloat/dry-dock repairs at all Turkish ports.";

  if (vessel) {
    const vesselTag = imo ? `${vessel} (IMO ${imo})` : vessel;
    return [
      greeting,
      `We noticed ${vesselTag} is bound for Turkish ports.`,
      serviceLine,
      "Please let us know if we can assist with any requirements.",
      "Seckin BILGIN | SBMarine | www.sbmarine.tr",
    ].join("\n");
  }

  return [
    greeting,
    serviceLine,
    "Please let us know if we can assist your fleet on upcoming Turkish port calls.",
    "Seckin BILGIN | SBMarine | www.sbmarine.tr",
  ].join("\n");
}

export function buildWhatsappLink(
  rawNumber: string | null | undefined,
  params: WhatsappMessageParams = {},
  options?: { fromWhatsappUrl?: boolean },
): string | null {
  const normalized = normalizeWhatsappNumber(rawNumber, options);
  if (!normalized) return null;
  const digits = normalized.slice(1);
  const msg = buildWhatsappMessage(params);
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}
