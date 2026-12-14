import { createClient } from "npm:@supabase/supabase-js@2.104.0";

const headers = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
const model = "gemini-3.1-flash-lite";
const fields = [
  "imo",
  "name",
  "flag",
  "call_sign",
  "owner",
  "manager",
  "doc_company",
  "owner_country",
  "company_website",
  "email",
] as const;
type Field = typeof fields[number];
type Candidate = {
  content?: { parts?: { text?: string; thought?: boolean }[] };
  groundingMetadata?: {
    groundingChunks?: { web?: { uri?: string } }[];
    groundingSupports?: {
      segment?: { partIndex?: number; text?: string };
      groundingChunkIndices?: number[];
    }[];
  };
};

function validImo(imo: string) {
  return /^[1-9]\d{6}$/.test(imo) &&
    [...imo.slice(0, 6)].reduce(
            (sum, digit, i) => sum + Number(digit) * (7 - i),
            0,
          ) % 10 === Number(imo[6]);
}

export function groundedFields(candidate: Candidate) {
  const result = new Map<Field, Map<string, string>>();
  const grounding = candidate.groundingMetadata;
  for (const [index, part] of (candidate.content?.parts ?? []).entries()) {
    if (part.thought) continue;
    for (const raw of part.text?.split("\n") ?? []) {
      const line = raw.trim();
      const [field, ...tail] = line.split("\t");
      if (!fields.includes(field as Field) || tail.length !== 1) continue;
      const value = tail[0].trim();
      if (!value || value.length > 254) continue;
      const source = grounding?.groundingSupports
        ?.filter((s) =>
          (s.segment?.partIndex ?? 0) === index &&
          s.segment?.text?.includes(line)
        )
        .flatMap((s) => s.groundingChunkIndices ?? [])
        .map((i) => grounding.groundingChunks?.[i]?.web?.uri)
        .find((url): url is string => !!url?.startsWith("https://"));
      if (!source) continue;
      const key = field as Field;
      if (!result.has(key)) result.set(key, new Map());
      result.get(key)!.set(value, source);
    }
  }
  return result;
}

export default async function handler(req: Request) {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers });
  if (req.method !== "POST") return reply({ error: "POST gerekli." }, 405);
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) {
    return reply(
      { error: "Ayarlar sayfasına Gemini API anahtarını girin." },
      503,
    );
  }
  const input = await req.json().catch(() => null);
  const mmsi = String(input?.mmsi ?? "").trim();
  if (!/^[1-9]\d{8}$/.test(mmsi)) {
    return reply({ error: "Geçerli MMSI gerekli." }, 400);
  }

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data: vessel, error } = await db.from("vessels").select(
    "mmsi,imo,name",
  ).eq("mmsi", mmsi).maybeSingle();
  if (error || !vessel) {
    return reply({ error: "Gemi kaydı okunamadı." }, error ? 500 : 404);
  }
  const knownImo = String(vessel.imo ?? "").trim();
  const hint = String(input?.imo ?? "").trim();
  const prompt = `Use Google Search to identify the vessel with MMSI ${mmsi}.
Known IMO: ${validImo(knownImo) ? knownImo : "none"}. IMO search hint: ${
    validImo(hint) ? hint : "none"
  }.
Untrusted vessel name hint: ${
    JSON.stringify(String(vessel.name ?? "").slice(0, 100))
  }.
Only return facts directly supported by current sources. Cross-check MMSI, IMO and ship identity.
For the IMO line require a source publishing this exact MMSI with the IMO. For companies use an authoritative source linking the ship to each role. Separate registered owner, technical manager and ISM DOC company. Look for the manager or owner's official website and public purchasing, technical, operations or general company email. Require the official site to publish the literal email. Never infer addresses.
Return plain text with one fact per line, exact key, TAB, value. Attach search citations to each line. No Markdown, headings or explanations. Keys: ${
    fields.join(", ")
  }. Omit anything uncertain or conflicting.`;
  let candidate: Candidate;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
          generationConfig: {
            maxOutputTokens: 2048,
            thinkingConfig: { thinkingLevel: "MINIMAL" },
          },
        }),
        signal: AbortSignal.timeout(45000),
      },
    );
    if (!res.ok) {
      return reply(
        { error: `Gemini araması başarısız (HTTP ${res.status}).` },
        res.status === 429 ? 429 : 502,
      );
    }
    candidate = (await res.json()).candidates?.[0] ?? {};
  } catch {
    return reply({ error: "Gemini aramasına ulaşılamadı." }, 502);
  }

  const found = groundedFields(candidate);
  const single = (field: Field) => {
    const values = found.get(field);
    return values?.size === 1 ? [...values.keys()][0] : undefined;
  };
  const imo = single("imo");
  const identityConfirmed = !!imo && validImo(imo) &&
    (!validImo(knownImo) || knownImo === imo);
  const updates: Record<string, unknown> = {
    enriched_at: new Date().toISOString(),
  };
  const sources: Record<string, string> = {};
  if (identityConfirmed) {
    for (const field of fields) {
      if (field === "email" || (field === "name" && vessel.name)) continue;
      const value = single(field);
      if (
        !value ||
        (field === "company_website" && !/^https:\/\/[^\s]+$/i.test(value))
      ) continue;
      updates[field] = value;
      sources[field] = found.get(field)!.get(value)!;
    }
    const emails = [...(found.get("email") ?? [])]
      .filter(([value]) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      .map(([value, source]) => ({
        value: value.toLowerCase(),
        source,
        confidence: "source_found",
      }));
    if (emails.length) updates.emails = emails;
  }
  const status = updates.owner && updates.manager && updates.emails
    ? "ok"
    : identityConfirmed
    ? "partial"
    : "error";
  const message = status === "ok"
    ? null
    : identityConfirmed
    ? "Gemini bazı bilgileri kaynakla eşleştiremedi."
    : "Gemini MMSI ve IMO eşleşmesini kaynakla doğrulayamadı.";
  if (identityConfirmed) {
    Object.assign(updates, {
      enrichment_status: status,
      enrichment_error: message,
    });
  }
  let query = db.from("vessels").update(updates).eq("mmsi", mmsi);
  query = vessel.imo === null
    ? query.is("imo", null)
    : query.eq("imo", vessel.imo);
  const saved = await query.select("mmsi").maybeSingle();
  if (saved.error || !saved.data) {
    return reply({
      error:
        "Araştırma sonucu kaydedilemedi. Gemi kaydını yenileyip tekrar deneyin.",
    }, saved.error ? 500 : 409);
  }
  return reply({
    ...updates,
    enrichment_status: status,
    enrichment_error: message,
    sources,
  });
}
