// SB Marine outreach mail şablonu — hem sunucudaki send-outreach-email fonksiyonu
// hem de frontend önizleme (Outreach sayfasındaki "Önizle" butonu) bu dosyayı kullanır.

export const PUBLIC_BASE_URL = "https://tracker.sbmship.com";

export const OUTREACH_BRAND = {
  fromName: "SBMarine",
  fromEmail: "seckin@sbmship.com",
  replyTo: "seckin@sbmship.com",
  companyFull: "SB Marine Gemi Tedarik Ve Dis Tic. San. A.S.",
  contactName: "Seckin BILGIN",
  phone: "+90 532 543 04 75",
  whatsappUrl: "https://wa.me/905325430475",
  website: "www.sbmarine.tr",
  websiteUrl: "https://www.sbmarine.tr",
  address: "Evliya Celebi Mah. Genc Osman Cad. No: 45/28, Tuzla - Istanbul / Turkiye",
  supplyImageUrl: `${PUBLIC_BASE_URL}/email-assets/supply.jpg`,
  safetyImageUrl: `${PUBLIC_BASE_URL}/email-assets/safety.jpg`,
  repairImageUrl: `${PUBLIC_BASE_URL}/email-assets/repair.jpg`,
} as const;

export interface OutreachInput {
  vessel_name?: string | null;
  imo?: string | null;
  recipient_company?: string | null;
  recipient_first_name?: string | null;
  unsubscribe_url?: string | null;
}

export interface BuiltEmail {
  subject: string;
  text: string;
  html: string;
}

function stripTurkishChars(s: string): string {
  return s
    .replace(/ç/g, "c")
    .replace(/Ç/g, "C")
    .replace(/ğ/g, "g")
    .replace(/Ğ/g, "G")
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .replace(/ö/g, "o")
    .replace(/Ö/g, "O")
    .replace(/ş/g, "s")
    .replace(/Ş/g, "S")
    .replace(/ü/g, "u")
    .replace(/Ü/g, "U");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildOutreachEmail(item: OutreachInput): BuiltEmail {
  const b = OUTREACH_BRAND;
  const vessel = stripTurkishChars(item.vessel_name?.trim() || "") || "your vessel";
  const imo = item.imo?.trim();
  const company = stripTurkishChars(item.recipient_company?.trim() || "");
  const firstName = stripTurkishChars(item.recipient_first_name?.trim() || "");
  const unsub = item.unsubscribe_url?.trim() || `${PUBLIC_BASE_URL}/unsubscribe`;

  const subject = `${vessel}${imo ? ` (IMO ${imo})` : ""} — Turkish port call / support`;

  const greeting = firstName
    ? `Dear ${firstName},`
    : company
      ? `Dear ${company} Team,`
      : "Dear Sirs,";

  const greetingHtml = firstName
    ? `Dear ${escapeHtml(firstName)},`
    : company
      ? `Dear <strong>${escapeHtml(company)}</strong> Team,`
      : "Dear Sirs,";

  const text = `${greeting}

We noticed that ${vessel}${imo ? ` (IMO ${imo})` : ""} is bound for Turkish ports.

We are SB Marine, based in Tuzla / Istanbul, supporting vessels at all Turkish ports and anchorages 24/7 with:

  • Provisions, bonded stores, deck & engine supplies
  • Urgent spare parts sourcing & LSA / FFE safety servicing
  • Riding squads, afloat & anchorage repairs, husbandry / CTM

If you have any current or upcoming requirements for ${vessel}, please let me know and we will gladly prepare a competitive offer.

Best regards,
${b.contactName}
${b.companyFull}
Phone: ${b.phone}
WhatsApp: ${b.whatsappUrl}
Web: ${b.websiteUrl}
Email: ${b.fromEmail}
${b.address}

If you prefer not to receive port-call updates from us, you may unsubscribe here:
${unsub}
`;

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f6f9;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:16px 8px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;">
          <tr>
            <td style="padding:22px 24px;">
              <p style="font-size:14px;margin:0 0 12px;">${greetingHtml}</p>

              <p style="font-size:13.5px;line-height:1.6;margin:0 0 10px;">
                We noticed that <strong>${escapeHtml(vessel)}</strong>${imo ? ` (IMO ${escapeHtml(imo)})` : ""} is bound for Turkish ports.
              </p>

              <p style="font-size:13.5px;line-height:1.6;margin:0 0 10px;">
                We are <strong>SB Marine</strong>, based in Tuzla / Istanbul, supporting vessels at all Turkish ports and anchorages 24/7 with:
              </p>

              <p style="font-size:13.5px;line-height:1.65;margin:0 0 12px;padding-left:12px;border-left:3px solid #0ea5e9;color:#334155;">
                • Provisions, bonded stores, deck &amp; engine supplies<br/>
                • Urgent spare parts sourcing &amp; LSA / FFE safety servicing<br/>
                • Riding squads, afloat &amp; anchorage repairs, husbandry / CTM
              </p>

              <p style="font-size:13.5px;line-height:1.6;margin:0 0 16px;">
                If you have any current or upcoming requirements for <strong>${escapeHtml(vessel)}</strong>, please let me know and we will gladly prepare a competitive offer.
              </p>

              <p style="font-size:13.5px;margin:0 0 6px;">Best regards,</p>
              <div style="font-size:13px;line-height:1.55;color:#334155;margin-bottom:14px;">
                <strong style="color:#0f172a;font-size:14px;">${escapeHtml(b.contactName)}</strong><br/>
                ${escapeHtml(b.companyFull)}<br/>
                Phone: <a href="tel:+905325430475" style="color:#0284c7;text-decoration:none;">${escapeHtml(b.phone)}</a> ·
                WhatsApp: <a href="${b.whatsappUrl}" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:none;">wa.me/905325430475</a><br/>
                Web: <a href="${b.websiteUrl}" target="_blank" rel="noopener" style="color:#0284c7;text-decoration:none;">${escapeHtml(b.website)}</a> ·
                Email: <a href="mailto:${b.fromEmail}" style="color:#0284c7;text-decoration:none;">${escapeHtml(b.fromEmail)}</a><br/>
                <span style="font-size:11.5px;color:#64748b;">${escapeHtml(b.address)}</span>
              </div>

              <!-- Compact 3-photo service strip -->
              <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e2e8f0;padding-top:12px;">
                <tr>
                  <td width="33.3%" valign="top" style="padding:12px 4px 0 0;">
                    <img src="${b.supplyImageUrl}" alt="SB Marine — Ship Supply &amp; Provisions" width="180" style="display:block;width:100%;max-width:180px;height:auto;border:0;outline:none;border-radius:5px;" />
                    <div style="font-size:10.5px;color:#475569;text-align:center;margin-top:4px;">Supply &amp; Provisions</div>
                  </td>
                  <td width="33.3%" valign="top" style="padding:12px 2px 0 2px;">
                    <img src="${b.safetyImageUrl}" alt="SB Marine — LSA / FFE Safety Servicing" width="180" style="display:block;width:100%;max-width:180px;height:auto;border:0;outline:none;border-radius:5px;" />
                    <div style="font-size:10.5px;color:#475569;text-align:center;margin-top:4px;">LSA / FFE Safety</div>
                  </td>
                  <td width="33.3%" valign="top" style="padding:12px 0 0 4px;">
                    <img src="${b.repairImageUrl}" alt="SB Marine — Spares &amp; Technical Repairs" width="180" style="display:block;width:100%;max-width:180px;height:auto;border:0;outline:none;border-radius:5px;" />
                    <div style="font-size:10.5px;color:#475569;text-align:center;margin-top:4px;">Spares &amp; Repairs</div>
                  </td>
                </tr>
              </table>

              <p style="font-size:11px;color:#94a3b8;margin:14px 0 0;padding-top:10px;border-top:1px solid #f1f5f9;">
                If you prefer not to receive port-call updates from us, you may
                <a href="${escapeHtml(unsub)}" style="color:#64748b;text-decoration:underline;">unsubscribe here</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body></html>`;

  return { subject, text, html };
}
