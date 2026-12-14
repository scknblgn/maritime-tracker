import { lookup, matchImo } from "./imo-lookup.ts";
const id = "538011629";
const row = {
  mmsi: { value: id },
  ship: { value: "Q1" },
  imo: { value: "1078688" },
  label: { value: "CSS Botan" },
};
Deno.test("MMSI only and matching name", () => {
  for (const name of [null, "CSS BOTAN"]) {
    if (matchImo(id, name, [row]) !== "1078688") throw Error("missing match");
  }
});
Deno.test("reject wrong ship, ambiguous MMSI and bad checksum", () => {
  for (
    const rows of [[], [row, row], [{ ...row, mmsi: { value: "538011630" } }], [
      { ...row, imo: { value: "1078689" } },
    ]]
  ) {
    if (matchImo(id, null, rows) !== null) throw Error("unsafe match");
  }
  if (matchImo(id, "Other", [row]) !== null) throw Error("wrong name");
});
Deno.test("no query without valid MMSI", async () => {
  for (const ids of [[], ["000000000"], ["invalid"]]) {
    if ((await lookup(ids)).length) throw Error("unexpected match");
  }
});
