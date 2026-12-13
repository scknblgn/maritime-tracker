import { aisStats, previousRegion, VoyageQueue, worldSubscription } from "./ais-collector.ts";
import { turkishPort } from "../shared/turkishPorts.ts";

function check(value: unknown, msg: string) {
  if (!value) throw new Error(msg);
}

Deno.test("Yalnız dünya geneli sefer mesajları", () => {
  check(JSON.stringify(worldSubscription.BoundingBoxes) === "[[[-90,-180],[90,180]]]", "coverage");
  check(worldSubscription.FilterMessageTypes.join() === "ShipStaticData", "types");
});
Deno.test("Kod, Türkçe isim ve son liman", () => {
  for (
    const [expected, inputs] of Object.entries({
      TUZLA: ["TRTUZ", "TR TUZ", "TR_TUZLA", "TUZLA SHIPYARD", "TRAMB-TRTUZ", "TRTUZ@@@"],
      MERSIN: [
        "TR ALI>TR MER",
        "NLAMS>>TRMER",
        "MERSIN/TURKIYE",
        "Mersin Turkey",
        "BRSSZ -> MERSİN",
        "TRMER VIA SUEZ",
      ],
      ISTANBUL: ["ESTAR>TRIST", "İstanbul"],
      SAMSUN: ["TRSSX"],
      YARIMCA: ["TR YAR"],
      ALIAGA: ["Aliağa"],
      HAYDARPASA: ["TRHAY"],
      DERINCE: ["TRDRC"],
      ISKENDERUN: ["TRISK"],
    })
  ) for (const input of inputs) check(turkishPort(input) === expected.toUpperCase(), input);
  for (
    const input of [
      "",
      "TR",
      "TRIESTE",
      "TRINIDAD",
      "TRTEK>GEBUS",
      "TRMER-NLAMS",
      "TUZLA TO PIRAEUS",
      "TRXYZ",
      "TRDNC",
      "BOSPHORUS",
      "ROTTERDAM VIA ISTANBUL",
      "MERSIN/EGPSD",
    ]
  ) {
    check(turkishPort(input) === null, input);
  }
});
const id = "710123456";
const report = (Destination: string) => ({
  MetaData: { MMSI: id, Latitude: -23.96, Longitude: -46.3 },
  Message: { ShipStaticData: { Destination, Name: "TEST" } },
});
Deno.test("Brezilya'dan gelen gemi, tekrarlı bildirim ve rota değişimi", async () => {
  const queue = new VoyageQueue();
  queue.receive(report("NLAMS"));
  queue.receive({ MetaData: { MMSI: id }, Message: { PositionReport: {} } });
  check(!queue.pending.size, "foreign records");
  queue.receive(report("BRSSZ>TRMER"));
  queue.receive(report("TRMER"));
  check(queue.pending.size === 1 && aisStats.outsidePreviousRegion > 0, "overseas");
  const stored: string[] = [];
  const db = {
    from: () => ({
      upsert: (rows: { destination: string }[]) => {
        stored.push(rows[0].destination);
        return {};
      },
      update: ({ destination }: { destination: null }) => ({
        in: (_: string, ids: string[]) => {
          if (destination === null && ids.includes(id)) stored.pop();
          return {};
        },
      }),
    }),
  } as unknown as Parameters<VoyageQueue["flush"]>[0];
  await queue.flush(db);
  check(stored.join() === "TRMER", "store");
  queue.receive(report("TRMER>ESBCN"));
  await queue.flush(db);
  check(!stored.length && !queue.tracked.size, "withdraw");
});

Deno.test("Konumsuz mesajlar yerel sayılmaz", () => {
  check(previousRegion({ latitude: -23.96, longitude: -46.3 }) === "outside", "Brazil");
  check(previousRegion({ Latitude: 41, Longitude: 29 }) === "inside", "Istanbul");
  check(previousRegion({ latitude: 0, longitude: 0 }) === "unknown", "zero");
  check(previousRegion({}) === "unknown", "missing");
});
