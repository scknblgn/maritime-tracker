import { groundedFields } from "../functions/enrich-vessel/index.ts";

Deno.test("Gemini bilgisi yalnız ilgili satıra kaynak eklenmişse kabul edilir", () => {
  const imo = "imo\t1078688";
  const owner = "owner\tÖrnek Firma";
  const source = "https://example.org/fleet";
  const fields = groundedFields({
    content: {
      parts: [{
        text: [imo, owner, "email\tpurchasing@example.org"].join("\n"),
      }],
    },
    groundingMetadata: {
      groundingChunks: [{ web: { uri: source } }],
      groundingSupports: [{
        segment: { text: imo },
        groundingChunkIndices: [0],
      }],
    },
  });
  if (
    fields.get("imo")?.get("1078688") !== source || fields.has("owner") ||
    fields.has("email")
  ) {
    throw new Error("Kaynaksız bilgi ayıklanamadı.");
  }
});
