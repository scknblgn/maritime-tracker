// Tek seferlik taşıma: eski Supabase projesindeki gemileri ve mail kayıtlarını
// okuyup bu sunucunun veritabanına yazar. Eski projede herkese açık okuma izni
// olan tablolar kullanılır (anon anahtar). Var olan kayıtlar güncellenir,
// tekrar çalıştırmak güvenlidir.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";

async function fetchAll(base: string, key: string, table: string, order: string): Promise<any[]> {
  const out: any[] = [];
  const PAGE = 1000;
  for (let from = 0; from < 200_000; from += PAGE) {
    const res = await fetch(`${base}/rest/v1/${table}?select=*&order=${order}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + PAGE - 1}` },
    });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

async function upsertChunks(db: SupabaseClient, table: string, rows: any[], onConflict: string) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 500), { onConflict });
    if (error) throw new Error(`${table} yazılamadı: ${error.message}`);
  }
}

export async function migrateFromLegacy(db: SupabaseClient) {
  const base = Deno.env.get("LEGACY_SUPABASE_URL");
  const key = Deno.env.get("LEGACY_SUPABASE_ANON_KEY");
  if (!base || !key) throw new Error("LEGACY_SUPABASE_URL / LEGACY_SUPABASE_ANON_KEY tanımlı değil");

  const vessels = await fetchAll(base, key, "vessels", "id.asc");
  await upsertChunks(db, "vessels", vessels, "id");

  const logs = await fetchAll(base, key, "email_outreach_log", "id.asc");
  await upsertChunks(db, "email_outreach_log", logs, "id");

  return { vessels: vessels.length, email_outreach_log: logs.length };
}
