import { parseCalls } from "./port-schedules.ts";
import { isTargetVessel, turkishPort } from "../shared/turkishPorts.ts";
import { VoyageQueue } from "./ais-collector.ts";

function check(ok: unknown) {
  if (!ok) throw Error("Unexpected result");
}

Deno.test("Terminal ve tersane adları yalnız son bacakta eşleşir", () => {
  for (
    const [raw, port] of Object.entries({
      "BRSSZ>SAFI PORT DERINCE": "SAFIPORT",
      "TR EYP": "EVYAP",
      "Evyap Port / Kocaeli": "EVYAP",
      "DP WORLD YARIMCA": "DP WORLD YARIMCA",
      "YILPORT GEBZE": "YILPORT",
      "ASYA PORT": "ASYAPORT",
      "KUM PORT": "KUMPORT",
      "MAR PORT": "MARPORT",
      "ZEYTİNBURNU ANCH": "ZEYTINBURNU",
      "YALOVA/ALTINOVA": "ALTINOVA",
      "TR YAL": "YALOVA",
      "DİLOVASI": "DILOVASI",
      "SOLVENTAŞ": "SOLVENTAS",
    })
  ) {
    check(turkishPort(raw) === port);
    check(!turkishPort(raw + ">EGPSD"));
  }
});
Deno.test("Gezi tekneleri hariç, kargo ve tankerler korunur", () => {
  const destination = "TRMER";
  for (const ship_type of [36, 37]) {
    check(!isTargetVessel({ destination, ship_type }));
  }
  for (const name of ["M/Y TEST", "S/Y TEST", "TEST YACHT"]) {
    check(!isTargetVessel({ name, destination }));
  }
  check(!isTargetVessel({ destination: "TRGCK" }));
  check(isTargetVessel({ destination: "TRGCK", ship_type: 80 }));
  check(!isTargetVessel({ destination, dimension_a: 10, dimension_b: 13 }));
  check(isTargetVessel({ destination, dimension_a: 10, dimension_b: 14 }));
  check(isTargetVessel({ destination, dimension_a: 10, dimension_b: 0 }));
  check(!isTargetVessel({ destination, ship_type: 40 }));
  check(isTargetVessel({ destination, ship_type: 40, imo: "1234567" }));
  const queue = new VoyageQueue();
  for (const Type of [37, 36, 60]) {
    queue.receive({
      Message: {
        ShipStaticData: {
          UserID: 123456789,
          Destination: destination,
          Type,
          Dimension: { A: 5, B: 6 },
        },
      },
    });
  }
  check(!queue.pending.size);
});
Deno.test("Sadece beklenen seferler, yerel saat ve IMO", () => {
  const row =
    "<tr><td>TEST</td><td>4.12.2026 09:00:00</td><td></td><td>A</td></tr>";
  const calls = parseCalls(
    "safi",
    "<table>Berthing Date" + row + "</table><table>Estimated Berthing Date" +
      row + "</table>",
  );
  check(calls.length === 1 && calls[0].time === "2026-12-04T09:00");
  check(
    parseCalls(
      "yil",
      "<table>ETA ATA<tr><td>TEST</td><td></td><td>1234567</td><td>B</td><td>15 Dec 2026 05:00</td><td>Inbound</td></tr></table>",
    )[0].time === "2026-12-15T05:00",
  );
  check(
    parseCalls(
      "evyap",
      '<table>Tahmini yanaşma<tr class="vbs-row" data-name="TEST" data-arr="2026-12-14T12:00" data-imo="1234567"></tr></table>',
    )[0].imo === "1234567",
  );
  check(
    parseCalls(
      "marlist",
      JSON.stringify({
        status: true,
        result: [{ GEMI: "TEST", YANASMA: "15.12.2026 10:00" }],
      }),
    ).length === 1,
  );
  const r = {
    VSL_NAME: "TEST",
    VSB_VOY_STATUS: "P",
    VSB_VOY_ESTBER_DATE: "20261215",
    VSB_VOY_ESTBER_TIME: "100000",
  };
  check(
    parseCalls(
      "asyadata",
      JSON.stringify([r, { ...r, VSB_VOY_CANCEL: "Y" }, {
        ...r,
        VSL_NAME: "DUMMY",
      }, { ...r, VSB_VOY_STATUS: "D" }]),
    ).length === 1,
  );
  let rejected = false;
  try {
    parseCalls("safi", "<html></html>");
  } catch {
    rejected = true;
  }
  check(rejected);
});
