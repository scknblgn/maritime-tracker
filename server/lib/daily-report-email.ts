// Her sabah 09:00'da (İstanbul saati) bir önceki günün gemi ve e-posta özetini gönderir.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.104.0";
import { OUTREACH_BRAND, PUBLIC_BASE_URL } from "../shared/outreachTemplate.ts";
import { istanbulDateKey, istanbulHour, loadAndBuildReport, type ReportResponse } from "./reports.ts";
import { getSetting, saveSetting } from "./settings.ts";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildDailyReportEmail(
  report: ReportResponse,
  reportDateStr: string,
): { subject: string; text: string; html: string } {
  const y = report.periods.yesterday;
  const w = report.periods.last7Days;
  const r30 = report.repeatVessels.days30;
  const r60 = report.repeatVessels.days60;
  const r90 = report.repeatVessels.days90;
  const topRepeat = r30.vessels.slice(0, 5);
  const reportsUrl = `${PUBLIC_BASE_URL}/reports`;

  const subject = `SBMarine Gunluk Rapor (${report.yesterdayKey}) — ${y.emailsSent} mail, ${y.visitsCount} gemi`;

  const repeatLinesText = topRepeat.length
    ? topRepeat
      .map((v) =>
        `- ${v.vesselName || v.mmsi} (IMO ${v.imo || "—"}): ${v.visitCount} kez · ${v.ports.join(", ") || "Türkiye"}${v.company ? ` · ${v.company}` : ""}`
      )
      .join("\n")
    : "- Henuz 30 gunde 2+ kez gelen gemi kaydi birikmedi (takip yeni basladi).";

  const text = `SBMarine Gunluk Ozet Raporu (${reportDateStr})

DUN (${report.yesterdayKey}):
- Yakalanan Turkiye seferi: ${y.visitsCount} (${y.uniqueVessels} tekil gemi)
- Arastirilan / maili bulunan gemi: ${y.enrichedVessels}
- Havuza eklenen yeni firma: ${y.newCompanies}
- Gonderilen mail: ${y.emailsSent} (${y.uniqueRecipients} tekil alici${y.emailsFailed ? `, ${y.emailsFailed} hata` : ""})

SON 7 GUN:
- Yakalanan sefer: ${w.visitsCount} (${w.uniqueVessels} tekil gemi)
- Arastirilan gemi: ${w.enrichedVessels} | Yeni firma: ${w.newCompanies}
- Gonderilen mail: ${w.emailsSent} (${w.uniqueRecipients} tekil alici)

TEKRAR GELEN GEMILER (2+ ziyaret):
- Son 1 ay: ${r30.repeatCount} gemi | Son 2 ay: ${r60.repeatCount} gemi | Son 3 ay: ${r90.repeatCount} gemi
${repeatLinesText}

Tum ayrintilar ve listeler icin:
${reportsUrl}
`;

  const repeatRowsHtml = topRepeat.length
    ? topRepeat
      .map(
        (v) => `<tr>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;"><strong>${esc(v.vesselName || v.mmsi)}</strong><br/><span style="color:#64748b;font-size:11px;">IMO ${esc(v.imo || "—")}</span></td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:center;"><strong>${v.visitCount}x</strong></td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${esc(v.ports.join(", ") || "Turkiye")}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${esc(v.company || "—")}</td>
        </tr>`,
      )
      .join("")
    : `<tr><td colspan="4" style="padding:10px 8px;color:#64748b;font-size:12px;">Henuz son 30 gunde 2+ kez gelen gemi kaydi birikmedi; AIS toplayici her yeni gelisi kalici kaydeder.</td></tr>`;

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:18px 8px;background:#f4f6f9;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;">
        <tr><td style="padding:22px 24px;">
          <h2 style="margin:0 0 4px;font-size:18px;color:#0f172a;">SBMarine Gunluk Rapor</h2>
          <p style="margin:0 0 16px;font-size:12.5px;color:#64748b;">Rapor tarihi: ${esc(reportDateStr)} · Dun: ${esc(report.yesterdayKey)}</p>

          <h3 style="margin:0 0 8px;font-size:14px;color:#0284c7;">Dun Ne Yapildi? (${esc(report.yesterdayKey)})</h3>
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:16px;font-size:13px;">
            <tr>
              <td style="padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;">Yakalanan Sefer<br/><strong style="font-size:18px;color:#0f172a;">${y.visitsCount}</strong> <span style="font-size:11px;color:#64748b;">(${y.uniqueVessels} gemi)</span></td>
              <td style="padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;">Arastirilan Gemi<br/><strong style="font-size:18px;color:#0f172a;">${y.enrichedVessels}</strong> <span style="font-size:11px;color:#64748b;">(+${y.newCompanies} firma)</span></td>
              <td style="padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;">Gonderilen Mail<br/><strong style="font-size:18px;color:#0f172a;">${y.emailsSent}</strong> <span style="font-size:11px;color:#64748b;">(${y.uniqueRecipients} kisi)</span></td>
            </tr>
          </table>

          <h3 style="margin:0 0 8px;font-size:14px;color:#0284c7;">Son 7 Gun Ozeti</h3>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#334155;">
            <strong>${w.visitsCount}</strong> Turkiye seferi (<strong>${w.uniqueVessels}</strong> tekil gemi) ·
            <strong>${w.enrichedVessels}</strong> arastirilan gemi ·
            <strong>${w.newCompanies}</strong> yeni firma ·
            <strong>${w.emailsSent}</strong> mail (<strong>${w.uniqueRecipients}</strong> alici${w.emailsFailed ? `, ${w.emailsFailed} hata` : ""})
          </p>

          <h3 style="margin:0 0 8px;font-size:14px;color:#0284c7;">Tekrar Gelen Gemiler (2+ Ziyaret)</h3>
          <p style="margin:0 0 8px;font-size:12.5px;color:#475569;">
            Son 1 Ay: <strong>${r30.repeatCount}</strong> · Son 2 Ay: <strong>${r60.repeatCount}</strong> · Son 3 Ay: <strong>${r90.repeatCount}</strong>
          </p>
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12.5px;margin-bottom:18px;">
            <thead>
              <tr style="background:#f1f5f9;text-align:left;">
                <th style="padding:6px 8px;">Gemi</th>
                <th style="padding:6px 8px;text-align:center;">Gelis</th>
                <th style="padding:6px 8px;">Limanlar</th>
                <th style="padding:6px 8px;">Firma</th>
              </tr>
            </thead>
            <tbody>${repeatRowsHtml}</tbody>
          </table>

          <a href="${reportsUrl}" style="display:inline-block;padding:10px 16px;background:#0284c7;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13px;font-weight:bold;">
            Tum Raporlari Sitede Ac
          </a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  return { subject, text, html };
}

export async function maybeSendDailyReport(
  db: SupabaseClient,
  options?: { force?: boolean; now?: Date },
): Promise<{ sent?: boolean; skipped?: string; to?: string; id?: string }> {
  const now = options?.now ?? new Date();
  const todayKey = istanbulDateKey(now);
  const hour = istanbulHour(now);

  if (!options?.force) {
    if (hour < 9) {
      return { skipped: `saat henüz ${hour} (09:00 bekleniyor)` };
    }
    if (getSetting("DAILY_REPORT_LAST_SENT_DATE") === todayKey) {
      return { skipped: `bugün (${todayKey}) zaten gönderildi` };
    }
  }

  const resendKey = getSetting("RESEND_API_KEY");
  if (!resendKey) {
    return { skipped: "RESEND_API_KEY yok" };
  }

  const recipient = (getSetting("ALERT_EMAIL") || OUTREACH_BRAND.signatureEmail).trim();
  const report = await loadAndBuildReport(db);
  const { subject, text, html } = buildDailyReportEmail(report, todayKey);

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${resendKey}`,
    },
    body: JSON.stringify({
      from: `${OUTREACH_BRAND.fromName} <${OUTREACH_BRAND.fromEmail}>`,
      to: [recipient],
      reply_to: OUTREACH_BRAND.replyTo,
      subject,
      html,
      text,
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.message || json?.error || `Resend HTTP ${res.status}`);
  }

  await saveSetting(db, "DAILY_REPORT_LAST_SENT_DATE", todayKey);
  console.log(`[daily-report] ${todayKey} raporu gönderildi -> ${recipient} (id=${json?.id})`);
  return { sent: true, to: recipient, id: json?.id };
}
