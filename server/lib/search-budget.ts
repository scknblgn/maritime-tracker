// Gemini "Google Arama" çağrıları için günlük sınır.
// Google, Gemini 3 modellerinde her arama sorgusunu ayrı ücretlendirir (ayda ilk 5.000 ücretsiz).
// Kesin ücretli sorgu sayısı API yanıtında dönmez; buradaki sayaç, yanıtta görünen sorguları
// sayan bir alt tahmindir. Bu yüzden varsayılan sınır ücretsiz kotanın altında tutulur.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";

export const DEFAULT_DAILY_SEARCH_LIMIT = 100;
const USAGE_KEY = "GEMINI_SEARCH_USAGE";

export interface UsageStore {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
}

export function settingsUsageStore(db: SupabaseClient): UsageStore {
  return {
    async read() {
      const { data, error } = await db.from("app_settings").select("value").eq("key", USAGE_KEY).maybeSingle();
      if (error) throw new Error(`Arama sayacı okunamadı: ${error.message}`);
      return data?.value ?? null;
    },
    async write(value) {
      const { error } = await db.from("app_settings").upsert({
        key: USAGE_KEY,
        value,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
    },
  };
}

// Geçersiz veya boş değer varsayılana döner; 0 aramaları tamamen kapatır.
export function parseDailyLimit(raw: string | undefined): number {
  const value = raw?.trim() ?? "";
  return /^\d{1,6}$/.test(value) ? Number(value) : DEFAULT_DAILY_SEARCH_LIMIT;
}

export function istanbulDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(now);
}

export class SearchBudget {
  private day = "";
  private used = 0;
  private store: UsageStore | null = null;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly limit: () => number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // Sayacı sunucu yeniden başladıktan sonra bir kez veritabanından okur.
  // Okunamazsa hata verir: sayaç bilinmeden ücretli arama yapılmaz.
  async load(store: UsageStore): Promise<void> {
    if (this.store) return;
    this.loading ??= (async () => {
      const raw = await store.read();
      try {
        const saved = JSON.parse(raw ?? "{}");
        if (typeof saved.day === "string" && Number.isFinite(saved.used)) {
          this.day = saved.day;
          this.used = saved.used;
        }
      } catch {
        // bozuk kayıt: bugünün sayacı sıfırdan başlar
      }
      this.store = store;
    })();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  snapshot() {
    this.rollDay();
    const limit = this.limit();
    return { day: this.day, used: this.used, limit, remaining: Math.max(0, limit - this.used) };
  }

  // Aramadan önce bir hak ayırır; hak kalmadıysa false döner.
  async reserve(): Promise<boolean> {
    if (!this.store || this.snapshot().remaining <= 0) return false;
    this.used++;
    await this.persist();
    return true;
  }

  // Ayrılan haktan sonra gerçekleşen sorgu sayısını işler (0 = ücretlenmedi, hakkı iade et).
  async settle(queries: number): Promise<void> {
    this.rollDay();
    this.used = Math.max(0, this.used + queries - 1);
    await this.persist();
  }

  private rollDay() {
    const today = istanbulDay(this.now());
    if (this.day !== today) {
      this.day = today;
      this.used = 0;
    }
  }

  private async persist() {
    try {
      await this.store?.write(JSON.stringify({ day: this.day, used: this.used }));
    } catch (e) {
      // Bellekteki sayaç geçerliliğini korur; sonraki yazma yeniden dener.
      console.warn("[search-budget] sayaç kaydedilemedi:", e);
    }
  }
}

export function countSearchQueries(queries: string[] | undefined): number {
  const unique = new Set((queries ?? []).map((q) => q.trim()).filter(Boolean));
  return Math.max(1, unique.size);
}

export const searchBudget = new SearchBudget(() => parseDailyLimit(Deno.env.get("GEMINI_DAILY_SEARCH_LIMIT")));
