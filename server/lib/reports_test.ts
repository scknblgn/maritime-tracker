import { buildDailyReportEmail } from "./daily-report-email.ts";
import { buildReportData, istanbulDateKey, istanbulHour } from "./reports.ts";
import { groupEventsIntoVisits, VISIT_GAP_MS } from "./vessel-visits.ts";

Deno.test("groupEventsIntoVisits 7 günden kısa sinyalleri 1, 7+ gün sonrakini yeni ziyaret sayar", () => {
  const day = 86_400_000;
  const base = Date.UTC(2026, 9, 1, 10, 0, 0);
  const events = [
    { mmsi: "271000111", timestampMs: base + 2 * day },
    { mmsi: "271000111", timestampMs: base },
    { mmsi: "271000111", timestampMs: base + 15 * day },
    { mmsi: "271000111", timestampMs: base + 17 * day },
    { mmsi: "271000111", timestampMs: base + 40 * day },
    { mmsi: "352000222", timestampMs: base + 5 * day },
  ];

  const groups = groupEventsIntoVisits(events, VISIT_GAP_MS);
  const ship1 = groups.filter((g) => g.mmsi === "271000111");
  const ship2 = groups.filter((g) => g.mmsi === "352000222");
  if (ship1.length !== 3) {
    throw new Error(`Beklenen 3 ziyaret, bulunan ${ship1.length}`);
  }
  if (ship2.length !== 1) {
    throw new Error(`Beklenen 1 ziyaret, bulunan ${ship2.length}`);
  }
});

Deno.test("buildReportData dün, son 7 gün ve 1/2/3 aylık tekrar gelen gemileri hesaplar", () => {
  const now = new Date("2026-12-15T06:30:00Z"); // İstanbul: 2026-12-15 09:30
  if (istanbulDateKey(now) !== "2026-12-15" || istanbulHour(now) !== 9) {
    throw new Error("İstanbul saat/tarih hesaplaması hatalı");
  }

  const visits = [
    // Dün (14 Aralık İstanbul)
    {
      mmsi: "271000111",
      imo: "9111111",
      vessel_name: "M/V ALPHA",
      port: "TUZLA",
      first_seen_at: "2026-12-14T10:00:00Z",
      last_seen_at: "2026-12-14T14:00:00Z",
    },
    // 20 gün önce aynı gemi (1 aylık pencerede 2 kez!)
    {
      mmsi: "271000111",
      imo: "9111111",
      vessel_name: "M/V ALPHA",
      port: "MERSIN",
      first_seen_at: "2026-11-25T10:00:00Z",
      last_seen_at: "2026-11-26T10:00:00Z",
    },
    // 45 gün önce başka bir gemi + dün tekrar (2 aylık pencerede 2 kez, 1 aylıkta 1 kez)
    {
      mmsi: "271000222",
      imo: "9222222",
      vessel_name: "M/V BETA",
      port: "ISTANBUL",
      first_seen_at: "2026-12-14T08:00:00Z",
      last_seen_at: "2026-12-14T12:00:00Z",
    },
    {
      mmsi: "271000222",
      imo: "9222222",
      vessel_name: "M/V BETA",
      port: "ALIAGA",
      first_seen_at: "2026-10-31T08:00:00Z",
      last_seen_at: "2026-10-31T12:00:00Z",
    },
    // Bugün (15 Aralık İstanbul)
    {
      mmsi: "271000333",
      imo: "9333333",
      vessel_name: "M/V GAMMA",
      port: "ISKENDERUN",
      first_seen_at: "2026-12-15T01:00:00Z",
      last_seen_at: "2026-12-15T03:00:00Z",
    },
  ];

  const vessels = [
    {
      mmsi: "271000111",
      imo: "9111111",
      name: "M/V ALPHA",
      destination: "TUZLA",
      manager: "Alpha Maritime Co",
      emails: [{ value: "ops@alpha.com" }],
      enriched_at: "2026-12-14T11:00:00Z",
      enrichment_status: "ok",
    },
  ];

  const companies = [
    { display_name: "Alpha Maritime Co", emails: [{ value: "ops@alpha.com" }], created_at: "2026-12-14T11:00:00Z" },
  ];

  const emailLogs = [
    {
      mmsi: "271000111",
      imo: "9111111",
      vessel_name: "M/V ALPHA",
      recipient_email: "ops@alpha.com",
      recipient_company: "Alpha Maritime Co",
      status: "sent",
      sent_at: "2026-12-14T12:00:00Z",
    },
    {
      mmsi: "271000222",
      imo: "9222222",
      vessel_name: "M/V BETA",
      recipient_email: "ops@alpha.com",
      recipient_company: "Alpha Maritime Co",
      status: "sent",
      sent_at: "2026-12-14T13:00:00Z",
    },
    {
      mmsi: "271000333",
      imo: "9333333",
      vessel_name: "M/V GAMMA",
      recipient_email: "bad@gamma.com",
      recipient_company: "Gamma Ltd",
      status: "failed",
      sent_at: "2026-12-12T10:00:00Z",
    },
  ];

  const report = buildReportData({ visits, vessels, companies, emailLogs, now });
  if (report.periods.yesterday.visitsCount !== 2 || report.periods.yesterday.emailsSent !== 2 || report.periods.yesterday.uniqueRecipients !== 1) {
    throw new Error(`Dün metrikleri hatalı: ${JSON.stringify(report.periods.yesterday)}`);
  }
  if (report.periods.today.visitsCount !== 1 || report.periods.last7Days.visitsCount !== 3 || report.periods.last7Days.emailsFailed !== 1) {
    throw new Error(`Bugün/7 gün metrikleri hatalı: ${JSON.stringify(report.periods)}`);
  }
  if (report.repeatVessels.days30.repeatCount !== 1 || report.repeatVessels.days60.repeatCount !== 2 || report.repeatVessels.days90.repeatCount !== 2) {
    throw new Error(`Tekrar ziyaret sayıları hatalı: 30=${report.repeatVessels.days30.repeatCount} 60=${report.repeatVessels.days60.repeatCount} 90=${report.repeatVessels.days90.repeatCount}`);
  }
  if (report.repeatVessels.days30.vessels[0].ports.join(",") !== "TUZLA,MERSIN") {
    throw new Error(`Liman listesi hatalı: ${report.repeatVessels.days30.vessels[0].ports}`);
  }

  const mail = buildDailyReportEmail(report, "2026-12-15");
  if (!mail.subject.includes("2026-12-14") || !mail.html.includes("M/V ALPHA") || !mail.html.includes("/reports")) {
    throw new Error("Günlük özet maili içeriği eksik");
  }
});
