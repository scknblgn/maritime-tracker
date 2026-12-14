import {
  groundedFields,
  isRelevantMailbox,
  rankedContacts,
} from "../functions/enrich-vessel/index.ts";

Deno.test("Gemini bilgisi yalnız ilgili satıra kaynak eklenmişse kabul edilir", () => {
  const imo = "imo\t1078688";
  const owner = "owner\tÖrnek Firma";
  const source = "https://example.org/fleet";
  const fields = groundedFields({
    content: {
      parts: [{
        text: [imo, owner, "procurement_email\tpurchasing@example.org"].join(
          "\n",
        ),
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
    fields.has("procurement_email")
  ) {
    throw new Error("Kaynaksız bilgi ayıklanamadı.");
  }
});

Deno.test("Firma e-postalarını kaynakla sıralar ve tekrarları kaldırır", () => {
  const source = "https://example.org/contact";
  const lines = [
    "general_email\tBUY@example.org",
    "operations_email\tops@example.org",
    "procurement_email\tbuy@example.org",
    "technical_email\tunsourced@example.org",
  ];
  const found = groundedFields({
    content: { parts: [{ text: lines.join("\n") }] },
    groundingMetadata: {
      groundingChunks: [{ web: { uri: source } }],
      groundingSupports: lines.slice(0, 3).map((text) => ({
        segment: { text },
        groundingChunkIndices: [0],
      })),
    },
  });
  const contacts = rankedContacts(found, "Example Shipping");
  if (
    contacts.length !== 2 || contacts[0].type !== "Satın alma" ||
    contacts[0].source !== source || contacts[0].company !== "Example Shipping"
  ) {
    throw new Error("Firma iletişim sonuçları hatalı.");
  }
});

Deno.test("Tanıtımla ilgisiz departmanlar elenir", () => {
  for (
    const local of [
      "marinehrmum",
      "ir",
      "sdcorporateaccounts",
      "dpa",
      "chartering",
      "telsizruhsat",
    ]
  ) {
    if (isRelevantMailbox(`${local}@example.com`)) throw new Error(local);
  }
  if (!isRelevantMailbox("purchasing.vessel@example.com")) {
    throw new Error("satın alma");
  }
});

Deno.test("TAB öneki olmadan sadece değer metni kaynak segmentindeyse bilgi korunur", () => {
  const source = "https://example.org/vessel/9359715";
  const found = groundedFields({
    content: {
      parts: [{
        text: "manager\tAtlas Ship Management Ltd\nowner\tHayali Firma",
      }],
    },
    groundingMetadata: {
      groundingChunks: [{ web: { uri: source } }],
      groundingSupports: [{
        segment: { text: "Managed by Atlas Ship Management Ltd since 2022." },
        groundingChunkIndices: [0],
      }],
    },
  });
  if (
    found.get("manager")?.get("Atlas Ship Management Ltd") !== source ||
    found.has("owner")
  ) {
    throw new Error("TAB'sız değer kaynak eşleşmesi başarısız.");
  }
});
