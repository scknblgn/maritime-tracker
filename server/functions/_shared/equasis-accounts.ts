// Shared helper for Equasis multi-account rotation.
// Picks a primary account based on ISO week (so usage spreads across weeks)
// and falls back to the next account when login fails or a page returns
// a quota / "too many requests" signal.

export type EquasisAccount = {
  email: string;
  password: string;
  label: string; // "1" | "2" | ...
};

export function getEquasisAccounts(): EquasisAccount[] {
  const accounts: EquasisAccount[] = [];
  const primary = {
    email: Deno.env.get("EQUASIS_EMAIL"),
    password: Deno.env.get("EQUASIS_PASSWORD"),
  };
  if (primary.email && primary.password) {
    accounts.push({ email: primary.email, password: primary.password, label: "1" });
  }
  // VPS sürümü: ikinci hesaba geçiş varsayılan olarak KAPALI.
  // Equasis kullanım şartları izin veriyorsa EQUASIS_ROTATION=true ile açılabilir.
  if (Deno.env.get("EQUASIS_ROTATION") !== "true") return accounts;
  // Look for EQUASIS_EMAIL_2 / EQUASIS_PASSWORD_2 ... EQUASIS_EMAIL_5 etc.
  for (let i = 2; i <= 5; i++) {
    const email = Deno.env.get(`EQUASIS_EMAIL_${i}`);
    const password = Deno.env.get(`EQUASIS_PASSWORD_${i}`);
    if (email && password) {
      accounts.push({ email, password, label: String(i) });
    }
  }
  return accounts;
}

// ISO week number (1-53) — used to round-robin the primary account so each
// account is "rested" on alternating weeks. Equasis' rolling 7-day quota is
// per-account, so this keeps both accounts under the limit during normal use.
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

export function orderAccountsByWeek(accounts: EquasisAccount[], now = new Date()): EquasisAccount[] {
  if (accounts.length <= 1) return accounts;
  const offset = isoWeek(now) % accounts.length;
  return [...accounts.slice(offset), ...accounts.slice(0, offset)];
}

// Pattern matched against either an Error message or raw HTML to decide whether
// to fall back to the next account. Keep wide; we can tighten after seeing
// real Equasis responses in logs.
const QUOTA_RE = /(quota|limit\s*(?:reached|exceeded)|too\s*many\s*requests|reached\s*the\s*maximum|maximum\s*number\s*of\s*(?:searches|consultations)|veuillez\s*r[eé]essayer|consultations?\s*par\s*semaine)/i;

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return QUOTA_RE.test(msg);
}

export function isQuotaHtml(html: string): boolean {
  return QUOTA_RE.test(html);
}

// Try `fn` against accounts in week-rotated order. On quota / login failure,
// fall back to the next account. Other errors bubble up immediately so we
// don't waste the alternate account on unrelated bugs.
export async function withEquasisAccount<T>(
  fn: (account: EquasisAccount) => Promise<T>,
): Promise<{ result: T; accountUsed: EquasisAccount }> {
  const accounts = orderAccountsByWeek(getEquasisAccounts());
  if (accounts.length === 0) throw new Error("Equasis credentials missing");

  let lastErr: unknown;
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    try {
      console.log(`[Equasis] using account #${acc.label} (attempt ${i + 1}/${accounts.length})`);
      const result = await fn(acc);
      return { result, accountUsed: acc };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      const quota = isQuotaError(e);
      const looksLikeLogin = /login|credentials|JSESSIONID|rejected/i.test(msg);
      if (i < accounts.length - 1 && (quota || looksLikeLogin)) {
        console.warn(`[Equasis] account #${acc.label} failed (${quota ? "quota" : "login"}): ${msg} — rotating to next account`);
        continue;
      }
      throw e;
    }
  }
  throw lastErr ?? new Error("Equasis: all accounts failed");
}
