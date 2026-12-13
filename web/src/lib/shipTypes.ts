// AIS Ship Type codes → Turkish labels
// Reference: ITU-R M.1371-5, Table 53
const SHIP_TYPE_MAP: Record<number, string> = {
  20: "Kanat Etkili",
  21: "Kanat Etkili (A)",
  22: "Kanat Etkili (B)",
  29: "Kanat Etkili (diğer)",
  30: "Balıkçı",
  31: "Çekici",
  32: "Çekici (200m+)",
  33: "Tarama",
  34: "Dalış Operasyonu",
  35: "Askeri",
  36: "Yelkenli",
  37: "Gezi Teknesi",
  40: "Hızlı Tekne",
  41: "Hızlı Tekne (A)",
  42: "Hızlı Tekne (B)",
  49: "Hızlı Tekne (diğer)",
  50: "Pilot",
  51: "Kurtarma",
  52: "Römorkör",
  53: "Liman Römorkörü",
  54: "Kirlilik Önleme",
  55: "Hukuk/Emniyet",
  56: "Yedek",
  57: "Yedek",
  58: "Tıbbi Taşıma",
  59: "RR Çözüm Gemisi",
  60: "Yolcu",
  61: "Yolcu (A)",
  62: "Yolcu (B)",
  63: "Yolcu (C)",
  64: "Yolcu (D)",
  69: "Yolcu (diğer)",
  70: "Kargo",
  71: "Kargo (A)",
  72: "Kargo (B)",
  73: "Kargo (C)",
  74: "Kargo (D)",
  79: "Kargo (diğer)",
  80: "Tanker",
  81: "Tanker (A)",
  82: "Tanker (B)",
  83: "Tanker (C)",
  84: "Tanker (D)",
  89: "Tanker (diğer)",
  90: "Diğer",
  91: "Diğer (A)",
  92: "Diğer (B)",
  93: "Diğer (C)",
  94: "Diğer (D)",
  99: "Diğer",
};

export function getShipTypeName(typeCode: number | undefined | null): string {
  if (typeCode == null || typeCode === 0) return "Bilinmiyor";
  if (SHIP_TYPE_MAP[typeCode]) return SHIP_TYPE_MAP[typeCode];
  // Range-based fallback
  if (typeCode >= 20 && typeCode < 30) return "Kanat Etkili";
  if (typeCode >= 40 && typeCode < 50) return "Hızlı Tekne";
  if (typeCode >= 60 && typeCode < 70) return "Yolcu";
  if (typeCode >= 70 && typeCode < 80) return "Kargo";
  if (typeCode >= 80 && typeCode < 90) return "Tanker";
  if (typeCode >= 90 && typeCode < 100) return "Diğer";
  return `Tip ${typeCode}`;
}

// Non-commercial type ranges to exclude by default
export function isCommercialVessel(typeCode: number | undefined | null): boolean {
  if (typeCode == null || typeCode === 0) return true; // keep unknowns, user can filter
  if (typeCode >= 30 && typeCode <= 37) return false; // fishing, towing, military, sailing, pleasure
  if (typeCode >= 50 && typeCode <= 57) return false; // pilot, rescue, tug
  if (typeCode >= 60 && typeCode <= 69) return false; // passenger
  if (typeCode >= 20 && typeCode <= 29) return false; // WIG
  if (typeCode >= 40 && typeCode <= 49) return false; // HSC
  return true;
}
