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
  MAR: "MARMARIS",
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

// Read the final declared leg. AIS destinations are free text, not verified port calls.
export function turkishPort(value?: string | null): string | null {
  if (!value || typeof value !== "string") return null;
  const text = value.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[@\x00]+$/g, "").trim();
  const route = text.split(/\s+VIA\s+/)[0];
  const legs = route.split(/<-+/)[0].split(/(?:[-=]*>+|→|\bTO\b|\bFOR\b|[;|])/);
  const last = legs[legs.length - 1].trim();
  if (!last) return null;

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

const holidayPorts = new Set([
  "BODRUM", "GOCEK", "DATCA", "FETHIYE", "MARMARIS", "BOZBURUN", "KAS", "KEMER",
  "ALTINKUM", "AYVALIK", "HISARONU", "CESME", "KUSADASI", "ALANYA",
]);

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
  const last = v.destination?.toUpperCase().split(/>|→|\bTO\b|\bFOR\b|[;|]/).pop() ?? "";
  if (/\b(MAR[Iİ]NA|YACHT CLUB|YAT L[Iİ]MAN[Iİ])\b/.test(last)) return false;
  if (type >= 70 && type <= 89) return true;
  if (holidayPorts.has(port)) return false;
  const { dimension_a: a, dimension_b: b } = v;
  if (a && b) return a + b >= 24;
  return !(type >= 40 && type <= 49 && !/^[1-9]\d{6}$/.test(v.imo ?? ""));
}
