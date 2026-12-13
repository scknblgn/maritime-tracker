import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

// VPS sürümü: API aynı alan adında /rest/v1 ve /functions/v1 altında çalışır.
// Giriş, sitenin önündeki parola korumasıyla (Caddy) yapılır; buradaki anahtar
// sadece PostgREST'in "anon" rolünü seçmek içindir.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string) || window.location.origin;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "public";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
