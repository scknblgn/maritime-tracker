import { leisureName } from "../shared/turkishPorts.ts";

const sources = {
  trabzon: [
    "Trabzon Limanı",
    "https://b2b.trabzonport.com.tr/GullsEyeWeb/View/WebPortal/VesselList.aspx",
  ],
  mardas: [
    "Mardaş Ambarlı",
    "https://online.mardas.com.tr/GullsEyeWeb/View/WebPortal/VesselList.aspx",
  ],
  evyap: [
    "Evyap Körfez",
    "https://dpwekorfez.dpworld.com.tr/LimanGemiBilgileri",
  ],
  safi: ["Safiport Derince", "https://www.safiport.com.tr/ship-tracking"],
  yarim: [
    "DP World Yarımca",
    "https://dpweyarimca.dpworld.com.tr/VesselBerthSchedule.aspx",
  ],
  yil: [
    "Yılport Gebze",
    "https://www.yilport.corexportsandterminals.com/tr/online-services/TRGEB/vessel-calendar",
  ],
  marlist: [
    "Marport",
    "https://online.marport.com.tr/marportonline/Home/RihtimIzleme",
  ],
  asyadata: ["Asyaport", "https://rihtim.asyaport.com/"],
};
type Key = keyof typeof sources;
type Call = { name: string; imo: string; time: string; berth: string };
type Program = {
  port: string;
  url: string;
  kind: string;
  updated: number;
  status: string;
  calls: Call[];
};

function clean(html: string) {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(
    /&amp;/g,
    "&",
  )
    .replace(
      /&#(x[\da-f]+|\d+);/gi,
      (_, n) => String.fromCharCode(Number("0" + n)),
    )
    .replace(/\s+/g, " ").trim();
}

function localTime(raw: string) {
  const m = raw.match(
    /^(\d{1,2})[. ](\d{1,2}|[A-Za-z]{3})[. ](\d{4}) (\d{1,2}):(\d\d)/,
  );
  if (!m) return raw;
  const month = Number(m[2]) ||
    "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(m[2]) +
      1;
  return m[3] + "-" + String(month).padStart(2, "0") + "-" +
    m[1].padStart(2, "0") + "T" + m[4].padStart(2, "0") + ":" + m[5];
}

export function parseCalls(key: Key, body: string) {
  const calls: Call[] = [];
  let candidates = 0;
  function add(name: string, raw: string, berth = "", imo = "") {
    candidates++;
    const time = localTime(String(raw));
    if (
      !name || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time) ||
      !Number.isFinite(Date.parse(time + ":00+03:00"))
    ) return;
    calls.push({
      name: name.trim(),
      time,
      berth: String(berth ?? ""),
      imo: /^[1-9]\d{6}$/.test(String(imo)) ? String(imo) : "",
    });
  }
  if (key === "asyadata") {
    const rows = JSON.parse(body);
    if (!Array.isArray(rows) || !rows.some((r) => r.VSB_VOY_STATUS)) {
      throw Error("Missing status");
    }
    for (const r of rows) {
      if (
        r.VSB_VOY_STATUS !== "P" || r.VSB_VOY_CANCEL === "Y" ||
        r.VSB_VOY_ACTBER_DATE || /DUMMY|EMPTY STORAGE|^DUMM$/i.test(r.VSL_NAME)
      ) continue;
      const day = String(r.VSB_VOY_ESTBER_DATE),
        t = String(r.VSB_VOY_ESTBER_TIME);
      add(
        r.VSL_NAME,
        day.slice(0, 4) + "-" + day.slice(4, 6) + "-" + day.slice(6) + "T" +
          t.slice(0, 2) + ":" + t.slice(2, 4),
        r.VSB_VOY_BERTHNO,
      );
    }
  } else if (key === "marlist") {
    const data = JSON.parse(body);
    const response = typeof data === "string" ? JSON.parse(data) : data;
    const rows = typeof response.result === "string"
      ? JSON.parse(response.result)
      : response.result;
    if (!response.status || !Array.isArray(rows)) throw Error("Missing result");
    for (const r of rows) add(r.GEMI, r.YANASMA, r.TERMINAL, r.IMO);
  } else {
    const arrivals = key === "trabzon" || key === "mardas";
    const heading = arrivals
      ? "Beklenen Tarih"
      : key === "safi"
      ? "Estimated Berthing Date"
      : key === "yil"
      ? "ETA ATA"
      : "Tahmini yanaşma";
    const tables = (body.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) ?? [])
      .filter((t) => clean(t).includes(heading));
    if (!tables.length) throw Error("Missing expected table");
    for (const table of tables) {
      for (const [row] of table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
        if (key === "yarim" || key === "evyap") {
          if (!row.includes('class="vbs-row"')) {
            continue;
          }
          const field = (id: string) =>
            clean(
              row.match(new RegExp("data-" + id + '="([^"]*)"'))?.[1] ?? "",
            );
          add(
            field("name") ||
              clean(row.match(/class="vbs-nm">([^<]+)/)?.[1] ?? ""),
            field("arr"),
            field("berth"),
            field("imo"),
          );
        } else {
          const c = Array.from(
            row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),
            (m) => clean(m[1]),
          );
          if (c.length < 4) continue;
          if (arrivals) {
            // Skip service placeholders and recreational craft in the terminal feed.
            if (
              c.length !== 8 || /^(\.|KUMPORT$|MARPORT$|DUMMY)/i.test(c[0]) ||
              /^(yat|yelkenli|gezi|yacht)/i.test(c[1]) ||
              (Number(c[3]) > 0 && Number(c[3]) < 24)
            ) continue;
            add(c[0], c[5] + " " + c[6], c[7]);
          } else if (key === "safi") add(c[0], c[1], c[3]);
          else if (c.at(-1) === "Inbound") add(c[0], c[4], c[3], c[2]);
        }
      }
    }
  }
  if (candidates && !calls.length) throw Error("Invalid schedule rows");
  return calls.filter((c) => !leisureName(c.name));
}

async function read(url: string, body?: URLSearchParams) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    method: body ? "POST" : "GET",
    body,
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  return response.text();
}

async function readCalendar(arg: number | "trabzon" | "mardas") {
  const script = typeof arg === "number" ? "./yilport.sh" : "./arrivals.sh";
  const command = new Deno.Command(new URL(script, import.meta.url), {
    args: [String(arg)],
    clearEnv: true,
  });
  const result = await command.output();
  if (!result.success) throw Error("Calendar fallback, exit " + result.code);
  return new TextDecoder().decode(result.stdout);
}

export async function download(key: Key) {
  const base = sources[key][1];
  if (key === "trabzon" || key === "mardas") {
    try {
      return parseCalls(key, await read(base));
    } catch (error) {
      console.warn("[program] retry", key, String(error));
      return parseCalls(key, await readCalendar(key));
    }
  }
  if (key === "marlist") {
    return parseCalls(
      key,
      await read(
        new URL("/marportonline/Api/restClient", base).href,
        new URLSearchParams({
          apiData: "null",
          apiPath: "/MarportOnline/getVessel_expected_DockPlans",
          apiType: "POST",
        }),
      ),
    );
  }
  if (key === "asyadata") {
    return parseCalls(key, await read(base + "api/vessels.ashx?mode=base"));
  }
  let html = key === "yil" ? await readCalendar(1) : await read(base);
  const calls = parseCalls(key, html);
  if (key === "yil") {
    for (
      let page = 2;
      /rel="next" href="[^"]*vessel-calendar\/expected\?page=/.test(html);
      page++
    ) {
      if (page > 20) throw Error("Pagination limit");
      html = await readCalendar(page);
      calls.push(...parseCalls(key, html));
    }
  }
  return calls;
}

const programs = new Map<Key, Program>();
export function refreshPrograms() {
  for (const key of Object.keys(sources) as Key[]) {
    const [port, url] = sources[key];
    const previous = programs.get(key) ??
      {
        port,
        url,
        kind: ["yil", "trabzon", "mardas"].includes(key) ? "Varış" : "Yanaşma",
        updated: 0,
        status: "loading",
        calls: [],
      };
    programs.set(key, previous);
    download(key).then((rows) => {
      const unique = new Map(rows.map((c) => [c.name + "|" + c.time, c]));
      programs.set(key, {
        ...previous,
        updated: Date.now(),
        status: "ok",
        calls: [...unique.values()],
      });
    }).catch((e) => {
      console.warn("[program]", key, e.message);
      programs.set(key, { ...previous, status: "error" });
    });
  }
}

export function schedules() {
  const now = Date.now();
  const today = new Date(now + 3 * 3600000).toISOString().slice(0, 10);
  return Response.json(
    [...programs.values()].map((p) => ({
      ...p,
      calls: now - p.updated > 86400000
        ? []
        : p.calls.filter((c) => c.time >= today),
    })),
    { headers: { "Cache-Control": "no-store" } },
  );
}
