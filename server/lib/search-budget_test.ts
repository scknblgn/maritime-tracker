import {
  countSearchQueries,
  DEFAULT_DAILY_SEARCH_LIMIT,
  parseDailyLimit,
  SearchBudget,
  type UsageStore,
} from "./search-budget.ts";

function memoryStore(initial: string | null = null): UsageStore & { value: string | null } {
  return {
    value: initial,
    read() {
      return Promise.resolve(this.value);
    },
    write(v: string) {
      this.value = v;
      return Promise.resolve();
    },
  };
}

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Beklenen ${expected}, gelen ${actual}`);
}

const noon = () => new Date("2026-12-22T09:00:00Z");

Deno.test("Günlük arama sınırı dolunca yeni arama hakkı verilmez", async () => {
  const budget = new SearchBudget(() => 3, noon);
  await budget.load(memoryStore());
  equal(await budget.reserve(), true);
  await budget.settle(2);
  equal(await budget.reserve(), true);
  equal(await budget.reserve(), false);
  equal(budget.snapshot().used, 3);
});

Deno.test("Eşzamanlı aramalar sınırı aşamaz", async () => {
  const budget = new SearchBudget(() => 2, noon);
  await budget.load(memoryStore());
  const granted = await Promise.all([1, 2, 3, 4].map(() => budget.reserve()));
  equal(granted.filter(Boolean).length, 2);
});

Deno.test("Sayaç yeniden başlatmada korunur, İstanbul gece yarısında sıfırlanır", async () => {
  const store = memoryStore();
  const before = new SearchBudget(() => 1, noon);
  await before.load(store);
  equal(await before.reserve(), true);

  let now = new Date("2026-12-22T20:59:00Z");
  const after = new SearchBudget(() => 1, () => now);
  await after.load(store);
  equal(await after.reserve(), false);
  now = new Date("2026-12-22T21:01:00Z");
  equal(await after.reserve(), true);
});

Deno.test("Ücretlenmeyen arama iade edilir, sayaç okunamazsa arama yapılmaz", async () => {
  const budget = new SearchBudget(() => 1, noon);
  equal(await budget.reserve(), false);
  let failed = false;
  await budget.load({ read: () => Promise.reject(new Error("db")), write: () => Promise.resolve() })
    .catch(() => failed = true);
  equal(failed, true);
  equal(await budget.reserve(), false);
  await budget.load(memoryStore());
  equal(await budget.reserve(), true);
  await budget.settle(0);
  equal(budget.snapshot().remaining, 1);
});

Deno.test("Sınır ayarı ve sorgu sayısı doğru okunur", () => {
  equal(parseDailyLimit(undefined), DEFAULT_DAILY_SEARCH_LIMIT);
  equal(parseDailyLimit("abc"), DEFAULT_DAILY_SEARCH_LIMIT);
  equal(parseDailyLimit("-5"), DEFAULT_DAILY_SEARCH_LIMIT);
  equal(parseDailyLimit("0"), 0);
  equal(parseDailyLimit(" 40 "), 40);
  equal(countSearchQueries(undefined), 1);
  equal(countSearchQueries(["a", "a", "", "b"]), 2);
});
