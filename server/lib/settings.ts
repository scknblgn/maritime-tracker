// Ayarlar ve gizli anahtarlar veritabanındaki app_settings tablosunda durur.
// Değerler sadece bu sunucuda kalır; ayar sayfası değerleri asla geri göstermez.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { b64url, safeEqual } from "./jwt.ts";

export interface SettingSpec {
  key: string;
  label: string;
  help: string;
  kind: "secret" | "text" | "flag";
}

export const SETTINGS: SettingSpec[] = [
  { key: "AISSTREAM_API_KEY", label: "AISStream API anahtarı", help: "Gemi konum verisi (aisstream.io)", kind: "secret" },
  { key: "GEMINI_API_KEY", label: "Gemini API anahtarı", help: "Google Arama ile gemi, firma ve e-posta araştırması", kind: "secret" },
  { key: "RESEND_API_KEY", label: "Resend API anahtarı", help: "Mail gönderimi ve alarm mailleri", kind: "secret" },
  { key: "ALERT_EMAIL", label: "Alarm e-posta adresi", help: "Yedekleme hatası gibi uyarılar buraya gider", kind: "text" },
  {
    key: "RCLONE_GDRIVE_TOKEN",
    label: "Google Drive bağlantı anahtarı",
    help: "rclone authorize \"drive\" komutunun verdiği {\"access_token\":...} satırı",
    kind: "secret",
  },
  {
    key: "BACKUP_ENCRYPTION_PASSWORD",
    label: "Yedek şifreleme parolası",
    help: "Drive'daki yedekler bununla şifrelenir. Kaybederseniz yedekler açılamaz; güvenli bir yere kaydedin.",
    kind: "secret",
  },
  { key: "AUTO_ENRICH_ENABLED", label: "Otomatik firma bilgisi çekme", help: "Gemini ile 30 dakikada bir, en fazla 1 gemi (+ ücretsiz yerel eşleştirme)", kind: "flag" },
  {
    key: "GEMINI_DAILY_SEARCH_LIMIT",
    label: "Günlük Google arama sınırı",
    help: "Boşsa 100. 0 yazarsanız ücretli aramalar durur. Google ayda ilk 5.000 aramayı ücretsiz verir; sayaç yaklaşıktır, faturadaki sayı daha yüksek olabilir.",
    kind: "text",
  },
  {
    key: "AUTO_SEND_ENABLED",
    label: "Otomatik mail gönderimi",
    help: "07:00–20:00 · Yeni gemi: 15 dk'da 1 · Takip (son 7 günün gemileri): ayrı 15 dk kanalında, 2 saat arayla (günde max 3/gemi, toplam 80/gün)",
    kind: "flag",
  },
  { key: "DAILY_REPORT_ENABLED", label: "Günlük özet raporu maili (09:00)", help: "Her sabah 09:00'da dünün gemi ve mail özetini gönderir", kind: "flag" },
];

const SPEC_KEYS = new Set(SETTINGS.map((s) => s.key));
let cache: Record<string, string> = {};

export async function loadSettings(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.from("app_settings").select("key, value");
  if (error) throw new Error(`Ayarlar okunamadı: ${error.message}`);
  cache = {};
  for (const row of data ?? []) {
    cache[row.key] = row.value;
    // Fonksiyonlar ayarları Deno.env üzerinden okur
    if (SPEC_KEYS.has(row.key)) Deno.env.set(row.key, row.value);
  }
}

export function getSetting(key: string): string | undefined {
  return cache[key] ?? Deno.env.get(key) ?? undefined;
}

export function isSet(key: string): boolean {
  return !!getSetting(key);
}

export async function saveSetting(db: SupabaseClient, key: string, value: string) {
  const { error } = await db.from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  cache[key] = value;
  if (SPEC_KEYS.has(key)) Deno.env.set(key, value);
}

// ---- Giriş parolası (PBKDF2-SHA256) ----
const ITER = 210_000;

async function pbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: ITER }, key, 256);
  return b64url(new Uint8Array(bits));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64url(salt)}$${await pbkdf2(password, salt)}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return false;
  const [scheme, , saltB64, hash] = stored.split("$");
  if (scheme !== "pbkdf2" || !saltB64 || !hash) return false;
  const salt = Uint8Array.from(atob(saltB64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return safeEqual(await pbkdf2(password, salt), hash);
}
