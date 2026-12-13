// Major Turkish ports and their common AIS destination codes/abbreviations
const TURKISH_PORTS: string[] = [
  // Full names
  "ISTANBUL", "IZMIR", "MERSIN", "ISKENDERUN", "ALIAGA", "GEMLIK", "DERINCE",
  "AMBARLI", "HAYDARPASA", "TRABZON", "SAMSUN", "ANTALYA", "BANDIRMA",
  "CANAKKALE", "TEKIRDAG", "MUDANYA", "NEMRUT", "ZONGULDAK", "SINOP",
  "GIRESUN", "RIZE", "HOPA", "BARTIN", "INEBOLU", "EREGLI", "FILYOS",
  "TUZLA", "YARIMCA", "GEBZE", "KOCAELI", "IZMIT", "YALOVA", "AKSAZ",
  "BODRUM", "MARMARIS", "FETHIYE", "KUSADASI", "DIKILI", "CESME",
  "TASUCU", "KARABIGA", "ERDEK", "CEYHAN", "DORTYOL", "BOTAŞ",
  "TUTUNCIFTLIK", "GOLCUK", "DILISKELESI", "SAMANDAG",
  // Common AIS abbreviations
  "TRIST", "TRISL", "TRIZM", "TRMER", "TRISK", "TRALI", "TRGEM",
  "TRDER", "TRAMB", "TRHAY", "TRTRB", "TRSAM", "TRANT", "TRBAN",
  "TRCNK", "TRTEK", "TRMUD", "TRNEM", "TRZON", "TRSIN", "TRGIR",
  "TRRIZ", "TRHOP", "TRBAR", "TRINE", "TRERE", "TRFIL", "TRTUZ",
  "TRYAR", "TRGEB", "TRKOC", "TRIZT", "TRYAL", "TRAKS", "TRBOD",
  "TRMAR", "TRFET", "TRKUS", "TRDIK", "TRCES", "TRTAS",
  // Country code prefix
  "TR ",
  // Bosphorus / strait references
  "BOGAZICI", "BOSPHORUS", "BOSPORUS",
  // Turkish waters / anchorage
  "TURKEY", "TURKIYE", "TURK",
  "MARMARA",
];

// Normalize and check if destination matches a Turkish port
export function isTurkishDestination(destination: string | null | undefined): boolean {
  if (!destination) return false;
  const d = destination.toUpperCase().trim();
  if (!d || d === "—") return false;

  // Check prefix TR (AIS UN/LOCODE format)
  if (d.startsWith("TR")) return true;

  // Check against known ports
  return TURKISH_PORTS.some(port => d.includes(port));
}
