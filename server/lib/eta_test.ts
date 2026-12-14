import { classifyEta, isStaleEta } from "../shared/eta.ts";

const NOW = new Date("2026-12-14T19:40:00Z");

Deno.test("classifyEta güncel, gelecek yıl ve eksik ETA tarihlerini doğru ayırır", () => {
  const upcomingDec = classifyEta(JSON.stringify({ Month: 12, Day: 16, Hour: 7, Minute: 0 }), NOW);
  if (upcomingDec.category !== "current" || upcomingDec.formatted !== "16/12 07:00" || upcomingDec.sortRank !== 0) {
    throw new Error(`Aralık ETA hatalı: ${JSON.stringify(upcomingDec)}`);
  }

  // Aralık ortasındayken Ocak/Şubat tarihleri gelecek yıl olarak yorumlanmalı
  const nextJan = classifyEta(JSON.stringify({ Month: 1, Day: 15, Hour: 13, Minute: 50 }), NOW);
  if (nextJan.category !== "current" || nextJan.formatted !== "15/01 13:50" || (nextJan.daysDiff ?? 0) < 20) {
    throw new Error(`Ocak ETA hatalı: ${JSON.stringify(nextJan)}`);
  }

  const nextFeb = classifyEta(JSON.stringify({ Month: 2, Day: 11, Hour: 12, Minute: 0 }), NOW);
  if (nextFeb.category !== "current" || (nextFeb.daysDiff ?? 0) < 40) {
    throw new Error(`Şubat ETA hatalı: ${JSON.stringify(nextFeb)}`);
  }

  // 20 Kasım (-24 gün): henüz 30 gün sınırının altında -> güncel
  const recentNov = classifyEta(JSON.stringify({ Month: 11, Day: 20, Hour: 10, Minute: 0 }), NOW);
  if (recentNov.category !== "current") {
    throw new Error(`Yakın Kasım ETA hatalı: ${JSON.stringify(recentNov)}`);
  }

  // Boş veya Day=0 / Month=0 -> missing
  for (const empty of [null, "", JSON.stringify({ Month: 0, Day: 0, Hour: 24, Minute: 60 })]) {
    const res = classifyEta(empty, NOW);
    if (res.category !== "missing" || res.formatted !== "—" || res.sortRank !== 1) {
      throw new Error(`Boş ETA hatalı (${empty}): ${JSON.stringify(res)}`);
    }
  }
});

Deno.test("classifyEta 30+ gün eski ETA tarihlerini stale olarak işaretler ve sona sıralar", () => {
  const cases = [
    JSON.stringify({ Month: 11, Day: 6, Hour: 14, Minute: 0 }),
    JSON.stringify({ Month: 8, Day: 19, Hour: 11, Minute: 0 }),
    JSON.stringify({ Month: 6, Day: 30, Hour: 12, Minute: 0 }),
    JSON.stringify({ Month: 5, Day: 5, Hour: 11, Minute: 0 }),
  ];

  for (const raw of cases) {
    const info = classifyEta(raw, NOW);
    if (info.category !== "stale" || info.sortRank !== 2 || !isStaleEta(raw, NOW)) {
      throw new Error(`Eski ETA yakalanmadı (${raw}): ${JSON.stringify(info)}`);
    }
  }
});
