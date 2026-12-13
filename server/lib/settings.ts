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
  { key: "EQUASIS_EMAIL", label: "Equasis e-posta", help: "Gemi sahibi/işletmeci bilgisi için", kind: "text" },
  { key: "EQUASIS_PASSWORD", label: "Equasis parola", help: "", kind: "secret" },
  { key: "HUNTER_API_KEY", label: "Hunter.io API anahtarı", help: "Firma e-posta adresleri", kind: "secret" },
  { key: "APOLLO_API_KEY", label: "Apollo API anahtarı", help: "Firma e-posta adresleri", kind: "secret" },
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
  { key: "AUTO_ENRICH_ENABLED", label: "Otomatik firma bilgisi çekme", help: "5 dakikada bir, 5 gemi", kind: "flag" },
  { key: "AUTO_SEND_ENABLED", label: "Otomatik mail gönderimi", help: "10 dakikada bir 1 mail, 08:00–20:00, günde en fazla 80", kind: "flag" },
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
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256);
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
