// Türkiye, port function 1 — https://github.com/datasets/un-locode/blob/main/data/code-list.csv
const codes: Record<string, string> = {
  "9AK": "PASAKOY",
  "ADA": "ADANA",
  "ADY": "YUMURTALIK",
  "AKB": "AKCAABAT",
  "AKC": "AKCANSA",
  "AKD": "AKDENIZ",
  "AKY": "AKCAY",
  "ALA": "ALANYA",
  "ALI": "ALIAGA",
  "AMA": "AMASRA",
  "AMR": "AMBARLI",
  "ANA": "ANAMUR",
  "AUT": "YENIKOY-AUTOPORT",
  "AYA": "AYANCIK",
  "AYD": "ALTINKUM",
  "AYT": "ANTALYA",
  "AYV": "AYVALIK",
  "BBI": "BEYLERBEYI",
  "BBP": "BABA POINT",
  "BDM": "BANDIRMA",
  "BEY": "BEYKOZ",
  "BHN": "BURHANIYE",
  "BOG": "BOGAZAGZI",
  "BOL": "BOLU",
  "BOT": "BOTAS",
  "BTS": "BESIKTAS",
  "BUY": "BUYUKCUKUR",
  "BXN": "BODRUM",
  "BZB": "BOZBURUN",
  "BZC": "BOZCAADA",
  "BZI": "BALIKESIR",
  "CAM": "CAMALTI",
  "CES": "CESME",
  "CID": "CIDE",
  "CKZ": "CANAKKALE",
  "CUB": "CUBUKLU",
  "DAR": "DARICA",
  "DAT": "DATCA",
  "DIK": "DIKILI",
  "DIL": "DILISKELESI",
  "DRC": "DERINCE",
  "DYL": "DORTYOL",
  "EDI": "EDIRNE",
  "EDO": "EDREMIT",
  "ENE": "ENEZ",
  "ERE": "EREGLI",
  "ERK": "ERDEK",
  "EYP": "EVYAP PORT /KOCAELI",
  "FAS": "FATSA",
  "FET": "FETHIYE",
  "FIN": "FINIKE",
  "FOC": "FOCA",
  "FRZ": "FIRUZKOY",
  "GCA": "GOKCEADA",
  "GCK": "GOCEK",
  "GEB": "GEBZE",
  "GEL": "GELIBOLU",
  "GEM": "GEMLIK",
  "GIR": "GIRESUN",
  "GKV": "AKCAPINAR",
  "GOR": "GORELE",
  "GTA": "GALATA",
  "GUL": "GULLUK",
  "GZE": "GERZE",
  "HAR": "HARAMIDERE",
  "HAS": "HASKOY",
  "HAY": "HAYDARPASA",
  "HER": "HEREKE",
  "HIS": "HISARONU",
  "HOP": "HOPA",
  "IDM": "ISDEMIR",
  "IDS": "ICDAS JETTY",
  "IGN": "IGNEADA",
  "INE": "INEBOLU",
  "ISK": "ISKENDERUN",
  "IST": "ISTANBUL",
  "IZM": "IZMIR",
  "IZT": "IZMIT",
  "KAR": "KARTAL",
  "KAS": "KAS",
  "KBS": "KABATAS",
  "KBY": "KARACABEY",
  "KFK": "KEFKEN",
  "KFZ": "KORFEZ",
  "KKY": "KARAKOY/ISTAMBUL",
  "KMR": "KEMER",
  "KMX": "KUMPORT",
  "KN2": "KONAK",
  "KOC": "KUSUKKUYU",
  "KPE": "KARTEPE",
  "KRB": "KARABIGA",
  "KRS": "KARASU",
  "KRT": "KARATAS",
  "KSP": "PORT OF KARASU",
  "KUS": "KUSADASI",
  "LMA": "LIMAS",
  "M47": "NUSAYBIN",
  "MAD": "MARDAS",
  "MAL": "MALTEPE",
  "MER": "MERSIN",
  "MFZ": "MERSIN-FREE ZONE",
  "MIM": "MIMARSINAN",
  "MPT": "MARPORT",
  "MRA": "MARMARA ADASI",
  "MRM": "MARMARIS",
  "MUD": "MUDANYA",
  "MVG": "MANAVGAT",
  "NEM": "NEMRUT BAY",
  "ODU": "ODUNLUK",
  "ORD": "ORDU",
  "PEN": "PENDIK",
  "PLP": "POLIPORT",
  "PZR": "PAZAR",
  "RIZ": "RIZE",
  "RZY": "ROTA-IZMIT BAY",
  "SER": "SERVIBURUN",
  "SIC": "SINOP",
  "SIL": "SILIVRI",
  "SLE": "SILE",
  "SRL": "SARAYLAR",
  "SRS": "SARISEKI",
  "SSX": "SAMSUN",
  "SUR": "SURMENE",
  "SUT": "SUTLUCE",
  "TAS": "TASUCU",
  "TEK": "TEKIRDAG",
  "TGT": "TOROS GUBRE TERMINAL, GUBRE",
  "TIR": "TIREBOLU",
  "TUR": "TURAN",
  "TUT": "TUTUNCIFTLIK",
  "TUZ": "TUZLA",
  "TZX": "TRABZON",
  "UNY": "UNYE",
  "URL": "URLA",
  "USK": "USKUDAR",
  "VAK": "VAKFIKEBIR",
  "YAL": "YALOVA",
  "YAR": "YARIMCA",
  "YIK": "YESILOVACIK",
  "YPO": "YILPORT",
  "ZEY": "ZEYTINBURNU",
  "ZON": "ZONGULDAK",
};
// Common non-standard AIS spellings. Do not accept an arbitrary TR prefix.
Object.assign(codes, {
  AMB: "AMBARLI",
  DER: "DERINCE",
  TRB: "TRABZON",
  SAM: "SAMSUN",
  ANT: "ANTALYA",
  BAN: "BANDIRMA",
  CNK: "CANAKKALE",
  SIN: "SINOP",
  BAR: "BARTIN",
  FIL: "FILYOS",
  BOD: "BODRUM",
  // Additional UN/LOCODE locations used as maritime destinations. TRMRM is Marmaris.
  MAR: "MARMARA EREGLISI",
  BTN: "BARTIN",
  API: "ALAPLI",
  ANC: "ALSANCAK",
  BIG: "BIGA",
  DLV: "DILOVASI",
  LAP: "LAPSEKI",
  SRK: "SARKOY",
  PAY: "PAYAS",
  ZIN: "ERZIN",
  YUM: "YUMURTALIK",
  AKS: "AKSAZ",
  CEY: "CEYHAN",
  TFZ: "TUZLA",
});

const names = new Set([
  ...Object.values(codes).filter((name) => name.length >= 4 && !name.includes("/") && !name.includes("-")),
  "ALTINOVA",
  "SOLVENTAS",
  "SAFIPORT",
  "BARTIN",
  "FILYOS",
  "KOCAELI",
  "CEYHAN",
  "SAMANDAG",
  "NEMRUT",
  "DILOVASI",
  "ISKENDERUN BAY",
  "KARADENIZ EREGLI",
  "YENIKOY",
  "EVYAP",
  "YILPORT",
  "ASYA PORT",
  "ASYAPORT",
  "MERSIN PORT",
  "TURKIYE",
  "TURKEY",
]);
const aliases: Record<string, string> = {
  "PORT OF KARASU": "KARASU",
  "EVYAP PORT /KOCAELI": "EVYAP",
  "ASYA PORT": "ASYAPORT",
  TURKEY: "TURKIYE",
  "KARADENIZ EREGLI": "EREGLI",
  "MERSIN PORT": "MERSIN",
  "NEMRUT BAY": "NEMRUT",
};
const lookup = new Map<string, string>();
for (const name of names) lookup.set(name, aliases[name] ?? name);
for (const [code, name] of Object.entries(codes)) lookup.set("TR" + code, aliases[name] ?? name);

export const holidayPorts = new Set([
  "BODRUM", "GOCEK", "DATCA", "FETHIYE", "MARMARIS", "BOZBURUN", "KAS", "KEMER",
  "ALTINKUM", "AYVALIK", "HISARONU", "CESME", "KUSADASI", "ALANYA",
]);

// Commercial destinations from TÜRKLİM and GİSBİR. A regional grouping is
// not evidence that a vessel has booked a particular berth or repair yard.
export const coastalPorts: Record<string, string[]> = {
  "Karadeniz": [
    "IGNEADA", "SILE", "KEFKEN", "KARASU", "ALAPLI", "EREGLI", "ERDEMIR", "ZONGULDAK", "CATALAGZI",
    "MUSLU", "EREN ENERJI", "FILYOS", "BARTIN", "AMASRA", "CIDE", "INEBOLU", "AYANCIK",
    "SINOP", "GERZE", "SAMSUN", "SAMSUNPORT", "TEKKEKOY", "YESILYURT", "TOROS SAMSUN",
    "UNYE", "FATSA", "ORDU", "GIRESUN", "TIREBOLU", "GORELE", "VAKFIKEBIR", "AKCAABAT",
    "TRABZON", "SURMENE", "CAMBURNU", "YENIAY", "RIZE", "RIPORT", "HOPA",
  ],
  "Marmara": [
    "ISTANBUL", "AMBARLI", "MARPORT", "KUMPORT", "MARDAS", "ZEYTINBURNU", "ZEYPORT",
    "HAYDARPASA", "PENDIK", "KARTAL", "TUZLA", "YALOVA", "ALTINOVA", "HERSEK", "BASISKELE",
    "KOCAELI", "IZMIT", "KORFEZ", "HEREKE", "DERINCE", "SAFIPORT", "EVYAP", "YARIMCA",
    "DP WORLD YARIMCA", "GEBZE", "DARICA", "DILOVASI", "DILISKELESI", "YILPORT", "YILPORT KORFEZ",
    "POLIPORT", "SOLVENTAS", "LIMAS", "BELDEPORT", "EFESANPORT", "ALTINTEL", "AUTOPORT",
    "YENIKOY", "YENIKOY-AUTOPORT", "TUTUNCIFTLIK", "GEMLIK", "GEMPORT", "BORUSAN PORT", "RODAPORT",
    "MUDANYA", "BANDIRMA", "ERDEK", "TEKIRDAG", "ASYAPORT", "MARTAS", "MARMARA EREGLISI",
    "BARBAROS", "CEYPORT TEKIRDAG", "CANAKKALE", "GELIBOLU", "KARABIGA", "BIGA", "DEGIRMENCIK",
    "ICDAS JETTY", "BEKIRLI", "LAPSEKI", "MARMARA ADASI", "SARAYLAR", "SILIVRI", "SARKOY",
  ],
  "Ege": [
    "ALIAGA", "NEMRUT", "NEMPORT", "BATILIMAN", "PETKIM", "SOCAR TERMINAL", "STAR RAFINERI",
    "EGE GUBRE", "IDC LIMANI", "IZMIR", "ALSANCAK", "DIKILI", "FOCA", "GULLUK", "AKCAY",
    "CESME", "KUSADASI", "BODRUM", "AYVALIK", "URLA", "DATCA", "MARMARIS", "BOZCAADA", "GOKCEADA",
  ],
  "Akdeniz": [
    "ANTALYA", "QTERMINALS ANTALYA", "ASBAS", "FINIKE", "FETHIYE", "GOCEK", "ALANYA", "ANAMUR",
    "TASUCU", "CEYPORT TASUCU", "YESILOVACIK", "MERSIN", "MERSIN-FREE ZONE", "MESBAS",
    "ADANA", "YUMURTALIK", "CEYHAN", "BOTAS", "TOROS CEYHAN", "HUNUTLU", "DORTYOL",
    "ISKENDERUN", "ISKENDERUN BAY", "LIMAKPORT", "ISDEMIR", "ASSAN PORT", "ATAKAS", "EKINCILER",
    "SARISEKI", "PAYAS", "ERZIN", "SAMANDAG",
  ],
};

// Unqualified names such as ADA and ATLAS are too ambiguous without a yard marker.
const yards: Record<string, string[]> = {
  "Karadeniz": ["EREGLI", "MED YILMAZ", "BULUT", "BASARAN", "TRABZON"],
  "Marmara": [
    "ADA", "ANADOLU", "ART", "ASTAS", "CEKSAN", "CELIKTRANS", "CINDEMIR", "DEARSAN", "DENTAS",
    "DESAN", "GEMAK", "GEMAK TGE", "GEMAK ALTINOVA", "GISAN", "GISAN ALTINOVA", "HIDRODINAMIK",
    "ISTANBUL", "KUZEY STAR", "RMK MARINE", "SANMAR", "SEDEF", "SELAH", "TK TUZLA", "TORLAK",
    "TURKTER", "YONCA", "ARGEM", "URSA", "ARI", "AYKIN", "BESIKTAS", "BOGAZICI", "CEMRE",
    "DOGRUYOL", "GURDESAN", "HATSAN", "HERSEK", "HICRI ERCILI", "OZATA", "SEFINE", "TERSAN",
    "ATLAS", "UZMAR", "NORSE", "GELIBOLU", "ICDAS",
  ],
  "Akdeniz": ["AKDENIZ", "DAMEN ANTALYA", "ARES"],
};
const regions = new Map<string, string>();
const facilities = new Map<string, string>();
const compact = (text:string) => text.replace(/[^A-Z0-9]/g, "");
for (const [region, ports] of Object.entries(coastalPorts)) {
  for (const port of ports) {
    regions.set(port, region);
    if (!holidayPorts.has(port)) facilities.set(compact(port), port);
  }
}
const uniqueYards = new Set(["TERSAN", "SEFINE", "GEMAK", "GEMAK ALTINOVA", "GEMAK TGE", "GISAN ALTINOVA", "DEARSAN", "KUZEY STAR", "MED YILMAZ", "UZMAR", "HATSAN", "OZATA"]);
for (const [region, names] of Object.entries(yards)) {
  for (const name of names) {
    const label = name + " SHIPYARD";
    regions.set(label, region);
    for (const suffix of ["SHIPYARD", "SHIPYARDS", "TERSANE", "TERSANESI", "SY", "DRYDOCK"]) {
      facilities.set(compact(name)+suffix, label);
    }
    if (uniqueYards.has(name)) facilities.set(compact(name), label);
  }
}
export function portRegion(port: string) {
  return regions.get(port) ?? "Diğer";
}

const facilityAliases: Record<string,string[]> = {
  EREGLI: ["KDZ EREGLI", "K EREGLI", "KARADENIZ EREGLI"],
  "MARMARA EREGLISI": ["M EREGLISI", "M EREGLI", "MARMARA EREGLI"],
  KARASU: ["IC KARASU", "PORT OF KARASU", "TRKSP"],
  "TOROS SAMSUN": ["TOROSPORT SAMSUN", "SAMSUN TOROS"],
  "TOROS CEYHAN": ["TOROSPORT CEYHAN", "CEYHAN TOROS"],
  YESILYURT: ["YESILYURT SAMSUN", "SAMSUN YESILYURT"],
  HOPA: ["HOPAPORT"], TRABZON: ["TRABZONPORT"], GIRESUN: ["GIRESUNPORT"],
  "EREN ENERJI": ["EREN PORT", "EREN ENERGY"],
  "ICDAS JETTY": ["ICDAS", "ICDAS 1", "ICDAS 2"],
  "BORUSAN PORT": ["BORUSAN GEMLIK", "GEMLIK BORUSAN"],
  "SOCAR TERMINAL": ["SOCAR ALIAGA", "ALIAGA SOCAR", "SOCAR TERMINAL ALIAGA"],
  "STAR RAFINERI": ["STAR REFINERY ALIAGA", "ALIAGA STAR"],
  "IDC LIMANI": ["IDC ALIAGA"], "QTERMINALS ANTALYA": ["PORT AKDENIZ", "QTERMINAL ANTALYA"],
  "LIMAKPORT": ["LIMAK ISKENDERUN", "LIMAKPORT ISKENDERUN", "ISKENDERUN LIMAKPORT"],
  "MERSIN": ["MIP MERSIN", "MERSIN MIP"],
  "CEYPORT TASUCU": ["TASUCU CEYPORT"], "CEYPORT TEKIRDAG": ["TEKIRDAG CEYPORT"],
  "SEFINE SHIPYARD": ["YALOVA SEFINE"], "TERSAN SHIPYARD": ["YALOVA TERSAN"],
  "GEMAK SHIPYARD": ["TUZLA GEMAK"], "DAMEN ANTALYA SHIPYARD": ["DAMEN SHIPYARDS ANTALYA"],
};
for (const [label, variants] of Object.entries(facilityAliases)) {
  for (const variant of variants) facilities.set(compact(variant), label);
}

function facility(text: string) {
  const key = compact(text);
  if (!key) return;
  // Try the full name first: TRABZON itself begins with TR.
  for (const name of [key, key.replace(/^TR/, "")]) {
    const base = name.replace(/(ANCHORAGE|ANCH|ROADS|LIMANI|PORT|TERMINAL|PILOT|DRYDOCK|SHIPYARDS?|TERSANE(SI)?|SY)$/, "");
    const target = facilities.get(name) ?? facilities.get(base) ?? (base !== name ? lookup.get(base) : undefined);
    if (target) return target;
  }
}

// Read the final declared leg. AIS destinations are free text, not verified port calls.
function finalLeg(value?: string | null) {
  if (!value || typeof value !== "string") return null;
  const text = value.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[@\x00]+$/g, "").trim();
  const route = text.split(/\s+VIA\s+/)[0];
  const legs = route.split(/<-+/)[0].split(/(?:[-=]*>+|→|\bTO\b|\bFOR\b|[;|])/);
  const last = legs[legs.length - 1].trim();
  return last || null;
}

export function isYardDestination(value: string, port: string) {
  return port.endsWith(" SHIPYARD") ||
    /\b(SHIP[ -]?YARDS?|TERSANE(SI)?|DRY[ -]?DOCK|S\/?Y)$/.test(finalLeg(value)?.replace(/[-/]TR$/, "") ?? "");
}

export function turkishPort(value?: string | null): string | null {
  const last = finalLeg(value);
  if (!last) return null;

  const matched = facility(last.replace(/[- /]+(TR|TURKEY|TURKIYE)$/, ""));
  if (matched) return matched;
  const terminal = last.replace(/[^A-Z0-9]/g, "").replace(/^TR/, "");
  if (/^(EVYAP(PORT)?(KOCAELI)?|DPWEKORFEZ|DPW(ORLD)?EVYAPKORFEZ)$/.test(terminal)) return "EVYAP";
  if (/^(SAFIPORT(DERINCE)?|DERINCESAFIPORT)$/.test(terminal)) return "SAFIPORT";
  if (/^DPW(ORLD)?(EVYAP)?YARIMCA$/.test(terminal)) return "DP WORLD YARIMCA";
  if (/^YILPORTGEBZE$/.test(terminal)) return "YILPORT";
  if (/^ZEYTINBURNU(ANCH|ANCHORAGE|DEMIR)?$/.test(terminal)) return "ZEYTINBURNU";
  if (/^(YALOVA)?ALTINOVA(SHIPYARDS?|TERSANE)?$/.test(terminal)) return "ALTINOVA";
  if (/^(KUM|MAR|ASYA|YIL|POLI)PORT$/.test(terminal)) return terminal;
  const parts = last.replace(/\bTR[ _.-]+([A-Z0-9]{3})\b/g, "TR$1")
    .replace(/\bTR[ _]+/g, "").replace(/_/g, " ").split(/[-/]+/).map((s) => s.trim()).filter(Boolean);
  while (parts.length > 1 && /^(TR|TURKEY|TURKIYE|ANCH|ANCHORAGE|SHIPYARD)$/.test(parts[parts.length - 1])) {
    parts.pop();
  }
  const finalPart = parts.pop() ?? "";
  const site = facility(finalPart);
  if (site) return site;
  if (lookup.has(finalPart)) return lookup.get(finalPart)!;
  const words = finalPart.replace(/[^A-Z0-9]+/g, " ").trim().split(/\s+/);
  while (
    words.length > 1 &&
    /^(TR|TURKEY|TURKIYE|ANCH|ANCHORAGE|SHIPYARD|SHIPYARDS|PORT|ROADS|LIMANI|TERMINAL|PILOT|AREA)$/.test(
      words[words.length - 1],
    )
  ) words.pop();
  for (let i = 0; i < words.length; i++) {
    const key = words.slice(i).join(" ");
    if (lookup.has(key)) return lookup.get(key)!;
  }
  return null;
}
export function isTurkishDestination(value?: string | null) {
  return turkishPort(value) !== null;
}

export function leisureName(name?: string | null) {
  return /^(?:[MS]\s*\/\s*Y\b)|\b(?:YACHT|GULET|Sailboat)\b/i.test(name?.trim() ?? "");
}

// Apply the same eligibility rules to incoming reports and historical rows.
export function isTargetVessel(v: {
  destination?: string | null;
  name?: string | null;
  ship_type?: number | null;
  imo?: string | null;
  dimension_a?: number | null;
  dimension_b?: number | null;
}) {
  const port = turkishPort(v.destination);
  const type = v.ship_type ?? 0;
  if (!port || type === 36 || type === 37 || leisureName(v.name)) return false;
  const last = finalLeg(v.destination) ?? "";
  if (/\b(MAR[Iİ]NA|YACHT CLUB|YAT L[Iİ]MAN[Iİ])\b/.test(last)) return false;
  if (type >= 70 && type <= 89) return true;
  if (holidayPorts.has(port)) return false;
  const { dimension_a: a, dimension_b: b } = v;
  if (a && b) return a + b >= 24;
  return !(type >= 40 && type <= 49 && !/^[1-9]\d{6}$/.test(v.imo ?? ""));
}
