import {
  type CandidateVessel,
  DAILY_LIMIT,
  FOLLOWUP_SOFT_CAP,
  selectNextOutreachCandidate,
  type SentOutreachLog,
  sortVesselEmailsByDepartment,
  type SuppressionSets,
} from "./outreach-scheduler.ts";

function assertEq<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: beklenen=${String(expected)}, gerçek=${String(actual)}`);
  }
}

function assertOk(cond: unknown, label: string) {
  if (!cond) throw new Error(`${label}: koşul sağlanmadı`);
}

function istanbulDate(isoWithoutOffset: string): Date {
  return new Date(`${isoWithoutOffset}+03:00`);
}

function makeVessel(
  overrides: Partial<CandidateVessel> & { mmsi: string },
): CandidateVessel {
  return {
    mmsi: overrides.mmsi,
    imo: overrides.imo ?? `900${overrides.mmsi.slice(0, 4)}`,
    name: overrides.name ?? `MV TEST ${overrides.mmsi}`,
    ship_type: overrides.ship_type ?? 70,
    dimension_a: 80,
    dimension_b: 20,
    destination: overrides.destination ?? "TUZLA",
    eta: "eta" in overrides ? overrides.eta : "16/12 10:00",
    owner: overrides.owner ?? "ACME SHIPPING LTD",
    manager: null,
    doc_company: null,
    enriched_at: overrides.enriched_at ?? "2026-12-10T10:00:00Z",
    emails: overrides.emails ?? [],
  };
}

const emptySuppression: SuppressionSets = {
  emails: new Set<string>(),
  domains: new Set<string>(),
};

Deno.test("aktif saat sınırı: 06:59 ve 20:00 durur, 07:00 ve 19:59 gönderir", () => {
  const vessel = makeVessel({
    mmsi: "271000001",
    emails: [{ value: "purchasing@ship-alpha.com", type: "Satın alma" }],
  });

  const r0659 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel],
    sentLogs: [],
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T06:59:00"),
  });
  assertEq(r0659.pick, null, "06:59 engellenmeli");
  if (!r0659.pick) assertEq(r0659.skipped, "outside_active_hours", "06:59 sebep");

  const r0700 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel],
    sentLogs: [],
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T07:00:00"),
  });
  assertOk(r0700.pick !== null, "07:00 göndermeli");

  const r1959 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel],
    sentLogs: [],
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T19:59:00"),
  });
  assertOk(r1959.pick !== null, "19:59 göndermeli");

  const r2000 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel],
    sentLogs: [],
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T20:00:00"),
  });
  assertEq(r2000.pick, null, "20:00 engellenmeli");
  if (!r2000.pick) assertEq(r2000.skipped, "outside_active_hours", "20:00 sebep");
});

Deno.test("primary mod: güncel ETA > eksik ETA > eski ETA sıralar ve departman önceliğini kullanır", () => {
  const now = istanbulDate("2026-12-15T07:00:00");
  const stale = makeVessel({
    mmsi: "271000010",
    eta: "01/11 10:00", // 44 gün eski
    enriched_at: "2026-12-01T08:00:00Z",
    emails: [{ value: "info@stale-co.com" }],
  });
  const missing = makeVessel({
    mmsi: "271000011",
    eta: null,
    enriched_at: "2026-12-02T08:00:00Z",
    emails: [{ value: "info@missing-co.com" }],
  });
  const current = makeVessel({
    mmsi: "271000012",
    eta: "17/12 14:00",
    enriched_at: "2026-12-14T08:00:00Z",
    emails: [
      { value: "info@current-co.com", type: "Genel iletişim" },
      { value: "tech@current-co.com", type: "Teknik" },
      { value: "supply@current-co.com", type: "Satın alma" },
    ],
  });
  const alreadySent = makeVessel({
    mmsi: "271000013",
    eta: "16/12 09:00",
    enriched_at: "2026-12-01T01:00:00Z",
    emails: [{ value: "supply@done-co.com" }, { value: "tech@done-co.com" }],
  });

  const logs: SentOutreachLog[] = [
    { mmsi: "271000013", recipient_email: "supply@done-co.com", sent_at: "2026-12-14T08:00:00+03:00" },
  ];

  const r1 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [stale, missing, alreadySent, current],
    sentLogs: logs,
    suppression: emptySuppression,
    now,
  });
  assertOk(r1.pick !== null, "güncel gemi seçilmeli");
  assertEq(r1.pick?.vessel.mmsi, "271000012", "güncel ETA en önde");
  assertEq(r1.pick?.addr, "supply@current-co.com", "Satın alma en önde");

  const logs2: SentOutreachLog[] = [
    ...logs,
    { mmsi: "271000012", recipient_email: "supply@current-co.com", sent_at: "2026-12-15T07:00:00+03:00" },
  ];
  const r2 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [stale, missing, alreadySent, current],
    sentLogs: logs2,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T07:15:00"),
  });
  assertEq(r2.pick?.vessel.mmsi, "271000011", "eksik ETA, eski ETA önünde");
});

Deno.test("followup mod: 5 ve 7 mailli gemide 2 saat arayla günde en fazla 3 mail, sonraki gün kalanlar", () => {
  const vessel7 = makeVessel({
    mmsi: "271000020",
    emails: [
      { value: "purchasing@five-ship.com", type: "Satın alma" },
      { value: "technical@five-ship.com", type: "Teknik" },
      { value: "ops@five-ship.com", type: "Operasyon" },
      { value: "info@five-ship.com", type: "Genel iletişim" },
      { value: "fleet@five-ship.com", type: "Teknik" },
      { value: "spares@five-ship.com", type: "Satın alma" },
      { value: "desk@five-ship.com", type: "Genel iletişim" },
    ],
  });

  // Sort sırası deterministik: Satın alma (purchasing, spares), Teknik (technical, fleet), Operasyon (ops), Genel (info, desk)
  const ordered = sortVesselEmailsByDepartment(vessel7.emails as { value: string; type?: string }[]);
  assertEq(ordered[0].value, "purchasing@five-ship.com", "1. Satın alma");
  assertEq(ordered[1].value, "spares@five-ship.com", "2. Satın alma");
  assertEq(ordered[2].value, "technical@five-ship.com", "3. Teknik");

  const logs: SentOutreachLog[] = [];

  // 1. Gün 07:00 — primary 1. maili atar
  const p1 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T07:00:00"),
  });
  assertEq(p1.pick?.addr, "purchasing@five-ship.com", "1. gün 1. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: p1.pick!.addr, sent_at: "2026-12-15T07:00:00+03:00" });

  // 08:59 (1 saat 59 dk) — henüz 2 saat dolmadı
  const fWait = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T08:59:00"),
  });
  assertEq(fWait.pick, null, "2 saat dolmadan atmamalı");
  if (!fWait.pick) assertEq(fWait.skipped, "no_followup_due", "2 saat bekleme sebebi");

  // 09:00 — 1. gün 2. mail
  const f2 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T09:00:00"),
  });
  assertEq(f2.pick?.addr, "spares@five-ship.com", "1. gün 2. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: f2.pick!.addr, sent_at: "2026-12-15T09:00:00+03:00" });

  // 11:00 — 1. gün 3. mail
  const f3 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T11:00:00"),
  });
  assertEq(f3.pick?.addr, "technical@five-ship.com", "1. gün 3. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: f3.pick!.addr, sent_at: "2026-12-15T11:00:00+03:00" });

  // 13:05 — 2 saat geçse bile 1. gün gemi başı 3 mail limiti doldu!
  const fCap = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T13:05:00"),
  });
  assertEq(fCap.pick, null, "günde 3 mailden fazlasını atmamalı");

  // 2. Gün 07:05 — 4. mail gider
  const f4 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-16T07:05:00"),
  });
  assertEq(f4.pick?.addr, "fleet@five-ship.com", "2. gün 4. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: f4.pick!.addr, sent_at: "2026-12-16T07:05:00+03:00" });

  // 2. Gün 09:05 — 5. mail, 11:05 — 6. mail, 13:10 — dur, 3. gün 07:05 — 7. mail
  const f5 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-16T09:05:00"),
  });
  assertEq(f5.pick?.addr, "ops@five-ship.com", "2. gün 5. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: f5.pick!.addr, sent_at: "2026-12-16T09:05:00+03:00" });

  const f6 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-16T11:05:00"),
  });
  assertEq(f6.pick?.addr, "info@five-ship.com", "2. gün 6. mail");
  logs.push({ mmsi: vessel7.mmsi, recipient_email: f6.pick!.addr, sent_at: "2026-12-16T11:05:00+03:00" });

  const fDay2Stop = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-16T13:10:00"),
  });
  assertEq(fDay2Stop.pick, null, "2. gün de max 3 mail");

  const f7 = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vessel7],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-17T07:05:00"),
  });
  assertEq(f7.pick?.addr, "desk@five-ship.com", "3. gün 7. mail");
});

Deno.test("kurumsal domain koruması: aynı firmadan 2. gemiye primary atmaz, followup günde max 3'te durur, webmail serbesttir", () => {
  const vAcme1 = makeVessel({
    mmsi: "271000031",
    enriched_at: "2026-12-10T08:00:00Z",
    emails: [
      { value: "supply1@acme-shipping.com", type: "Satın alma" },
      { value: "tech1@acme-shipping.com", type: "Teknik" },
      { value: "ops1@acme-shipping.com", type: "Operasyon" },
      { value: "info1@acme-shipping.com", type: "Genel iletişim" },
    ],
  });
  const vAcme2 = makeVessel({
    mmsi: "271000032",
    enriched_at: "2026-12-10T09:00:00Z",
    emails: [
      { value: "supply2@acme-shipping.com", type: "Satın alma" },
    ],
  });
  const vOther = makeVessel({
    mmsi: "271000033",
    enriched_at: "2026-12-10T10:00:00Z",
    emails: [{ value: "supply@other-marine.com", type: "Satın alma" }],
  });

  const logs: SentOutreachLog[] = [
    { mmsi: vAcme1.mmsi, recipient_email: "supply1@acme-shipping.com", sent_at: "2026-12-15T07:00:00+03:00" },
  ];

  // Primary mod: vAcme2 aynı domain olduğu için atlanır, vOther seçilir
  const p = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vAcme1, vAcme2, vOther],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T07:15:00"),
  });
  assertEq(p.pick?.vessel.mmsi, vOther.mmsi, "aynı domaindeki 2. gemiye primary atmamalı");

  // Followup mod: vAcme1'e 2 ve 3. mail gider, sonra 4. mail domain limitine takılır
  logs.push(
    { mmsi: vAcme1.mmsi, recipient_email: "tech1@acme-shipping.com", sent_at: "2026-12-15T09:00:00+03:00" },
    { mmsi: vAcme1.mmsi, recipient_email: "ops1@acme-shipping.com", sent_at: "2026-12-15T11:00:00+03:00" },
  );
  // vAcme2'ye farklı gemi bile olsa acme-shipping.com bugün 3 mail aldığı için followup da gitmez
  const logsWithAcme2Earlier: SentOutreachLog[] = [
    ...logs,
    { mmsi: vAcme2.mmsi, recipient_email: "seed@other-branch.com", sent_at: "2026-12-14T10:00:00+03:00" },
  ];
  const fBlockedDom = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [vAcme1, vAcme2],
    sentLogs: logsWithAcme2Earlier,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T13:05:00"),
  });
  assertEq(fBlockedDom.pick, null, "aynı kurumsal domaine günde max 3 mail");

  // Ücretsiz webmail (gmail.com) kısıtlanmaz
  const g1 = makeVessel({
    mmsi: "271000034",
    enriched_at: "2026-12-11T08:00:00Z",
    emails: [{ value: "shipone.supply@gmail.com" }],
  });
  const g2 = makeVessel({
    mmsi: "271000035",
    enriched_at: "2026-12-11T09:00:00Z",
    emails: [{ value: "shiptwo.supply@gmail.com" }],
  });
  const pg = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [g1, g2],
    sentLogs: [{ mmsi: g1.mmsi, recipient_email: "shipone.supply@gmail.com", sent_at: "2026-12-15T07:00:00+03:00" }],
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T07:15:00"),
  });
  assertEq(pg.pick?.vessel.mmsi, g2.mmsi, "ücretsiz webmail domain sınırı uygulanmamalı");
});

Deno.test("followup mod: bugün 1. mailini almış aktif seri, dünkü backlog gemisinin önüne geçer", () => {
  const yesterdayBacklog = makeVessel({
    mmsi: "271000040",
    eta: "16/12 10:00",
    enriched_at: "2026-12-10T08:00:00Z",
    emails: [
      { value: "supply@old-backlog.com", type: "Satın alma" },
      { value: "tech@old-backlog.com", type: "Teknik" },
    ],
  });
  const todayStarted = makeVessel({
    mmsi: "271000041",
    eta: "17/12 10:00",
    enriched_at: "2026-12-15T06:00:00Z",
    emails: [
      { value: "supply@today-started.com", type: "Satın alma" },
      { value: "tech@today-started.com", type: "Teknik" },
    ],
  });

  const logs: SentOutreachLog[] = [
    { mmsi: yesterdayBacklog.mmsi, recipient_email: "supply@old-backlog.com", sent_at: "2026-12-14T10:00:00+03:00" },
    { mmsi: todayStarted.mmsi, recipient_email: "supply@today-started.com", sent_at: "2026-12-15T07:00:00+03:00" },
  ];

  const f = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [yesterdayBacklog, todayStarted],
    sentLogs: logs,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T09:05:00"),
  });
  assertEq(f.pick?.vessel.mmsi, todayStarted.mmsi, "bugün başlayan serinin 2. maili öncelikli");
});

Deno.test("followup yumuşak kota (40) ve günlük toplam limit (80)", () => {
  const primaryCandidate = makeVessel({
    mmsi: "271000050",
    emails: [{ value: "supply@fresh-primary.com" }],
  });
  const followupCandidate = makeVessel({
    mmsi: "271000051",
    emails: [
      { value: "first@followup-ready.com" },
      { value: "second@followup-ready.com" },
    ],
  });

  // 40 adet followup logu oluştur (20 farklı eski geminin bugünkü 2şer maili -> 40 followup)
  const logs40: SentOutreachLog[] = [];
  for (let i = 0; i < FOLLOWUP_SOFT_CAP; i++) {
    const m = `271900${String(i).padStart(3, "0")}`;
    logs40.push(
      { mmsi: m, recipient_email: `a${i}@d${i}.com`, sent_at: "2026-12-14T09:00:00+03:00" },
      { mmsi: m, recipient_email: `b${i}@d${i}.com`, sent_at: "2026-12-15T07:00:00+03:00" },
    );
  }
  logs40.push({
    mmsi: followupCandidate.mmsi,
    recipient_email: "first@followup-ready.com",
    sent_at: "2026-12-14T09:00:00+03:00",
  });

  // 40 followup atılmışken bekleyen primary gemi varsa followup durur
  const fSoft = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [primaryCandidate, followupCandidate],
    sentLogs: logs40,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T12:00:00"),
  });
  assertEq(fSoft.pick, null, "primary beklerken followup 40'ta durmalı");
  if (!fSoft.pick) assertEq(fSoft.skipped, "followup_soft_cap", "soft cap sebebi");

  // Bekleyen primary yoksa followup devam edebilir (80'e kadar)
  const fNoPrimary = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [followupCandidate],
    sentLogs: logs40,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T12:00:00"),
  });
  assertEq(fNoPrimary.pick?.addr, "second@followup-ready.com", "primary yoksa followup 40 üstüne çıkabilir");

  // Günlük 80 sınırına ulaşınca hem primary hem followup durur
  const logs80: SentOutreachLog[] = [];
  for (let i = 0; i < DAILY_LIMIT; i++) {
    logs80.push({
      mmsi: `271800${String(i).padStart(3, "0")}`,
      recipient_email: `u${i}@lim${i}.com`,
      sent_at: "2026-12-15T10:00:00+03:00",
    });
  }
  const r80 = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [primaryCandidate],
    sentLogs: logs80,
    suppression: emptySuppression,
    now: istanbulDate("2026-12-15T12:00:00"),
  });
  assertEq(r80.pick, null, "80 günlük limit dolunca durmalı");
  if (!r80.pick) assertEq(r80.skipped, "daily_limit", "daily_limit sebebi");
});

Deno.test("suppression, çöp domain ve extraSkippedPairs filtreleri", () => {
  const vessel = makeVessel({
    mmsi: "271000060",
    emails: [
      { value: "junk@duckduckgo.com", type: "Satın alma" },
      { value: "blocked@suppressed-co.com", type: "Satın alma" },
      { value: "dup@good-co.com", type: "Satın alma" },
      { value: "tech@good-co.com", type: "Teknik" },
    ],
  });

  const sup: SuppressionSets = {
    emails: new Set<string>(),
    domains: new Set<string>(["suppressed-co.com"]),
  };

  const r = selectNextOutreachCandidate({
    mode: "primary",
    vessels: [vessel],
    sentLogs: [],
    suppression: sup,
    extraSkippedPairs: new Set(["271000060::dup@good-co.com"]),
    now: istanbulDate("2026-12-15T07:00:00"),
  });
  assertEq(r.pick?.addr, "tech@good-co.com", "çöp, engelli ve duplicate atlanıp geçerli mail seçilmeli");
});

Deno.test("followup mod: ilk maili 7 günden eski gemileri atlar, 6 günlük taze gemiye atar", () => {
  const now = istanbulDate("2026-12-15T12:00:00");

  const eightDaysOld = makeVessel({
    mmsi: "271000070",
    emails: [
      { value: "first@eight-days.com", type: "Satın alma" },
      { value: "second@eight-days.com", type: "Teknik" },
    ],
  });
  const fourMonthsOld = makeVessel({
    mmsi: "271000071",
    emails: [
      { value: "first@old-legacy.com", type: "Satın alma" },
      { value: "second@old-legacy.com", type: "Teknik" },
    ],
  });
  const sixDaysFresh = makeVessel({
    mmsi: "271000072",
    emails: [
      { value: "first@fresh-six.com", type: "Satın alma" },
      { value: "second@fresh-six.com", type: "Teknik" },
    ],
  });

  const logs: SentOutreachLog[] = [
    // 8 gün önce ilk mail (hatta bugün sabah bir takip gitmiş olsa bile ilk mail > 7 gün olduğu için durmalı)
    { mmsi: eightDaysOld.mmsi, recipient_email: "first@eight-days.com", sent_at: "2026-12-07T08:00:00+03:00" },
    // 4 ay önce ilk mail
    { mmsi: fourMonthsOld.mmsi, recipient_email: "first@old-legacy.com", sent_at: "2026-07-15T10:00:00+03:00" },
    // 6 gün önce ilk mail
    { mmsi: sixDaysFresh.mmsi, recipient_email: "first@fresh-six.com", sent_at: "2026-12-09T13:00:00+03:00" },
  ];

  // Sadece 8 günlük ve 4 aylık varsa takip atmaz
  const onlyOld = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [eightDaysOld, fourMonthsOld],
    sentLogs: logs,
    suppression: emptySuppression,
    now,
  });
  assertEq(onlyOld.pick, null, "ilk maili 7 günden eski gemiye takip gitmemeli");
  if (!onlyOld.pick) assertEq(onlyOld.skipped, "no_followup_due", "7 gün dışı sebep");

  // 6 günlük taze gemi seçilir
  const withFresh = selectNextOutreachCandidate({
    mode: "followup",
    vessels: [eightDaysOld, fourMonthsOld, sixDaysFresh],
    sentLogs: logs,
    suppression: emptySuppression,
    now,
  });
  assertEq(withFresh.pick?.vessel.mmsi, sixDaysFresh.mmsi, "6 günlük gemi seçilmeli");
  assertEq(withFresh.pick?.addr, "second@fresh-six.com", "2. adres seçilmeli");
});
