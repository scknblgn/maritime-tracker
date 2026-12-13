// SB Marine outreach mail şablonu — hem sunucudaki send-outreach-email fonksiyonu
// hem de frontend önizleme (Outreach sayfasındaki "Önizle" butonu) bu dosyayı kullanır.

export const PUBLIC_BASE_URL = "https://tracker.sbmship.com";

export const OUTREACH_BRAND = {
  fromName: "SB Marine",
  fromEmail: "seckin@sbmship.com",
  replyTo: "seckin@sbmship.com",
  companyFull: "SB Marine Gemi Tedarik Ve Dış Tic. San. A.Ş.",
  contactName: "Seçkin BİLGİN",
  phone: "+90 532 543 04 75",
  whatsappUrl: "https://wa.me/00905325430475",
  website: "www.sbmarine.tr",
  address: "Tuzla — Istanbul / TÜRKİYE",
  catalogImageUrl: `${PUBLIC_BASE_URL}/email-assets/sbmarine-catalog.png`,
  catalogLinkUrl: "https://www.sbmarine.tr",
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
  const vessel = item.vessel_name?.trim() || "your vessel";
  const company = item.recipient_company?.trim();
  const firstName = item.recipient_first_name?.trim();
  const unsub = item.unsubscribe_url?.trim() || `${PUBLIC_BASE_URL}/unsubscribe`;

  const subject = `${vessel} — Supply, Spare Parts & Technical Support in Turkish Waters`;

  const greeting = firstName
    ? `Dear ${firstName},`
    : company
      ? `Dear ${company} Team,`
      : "Dear Sirs,";

  const text = `${greeting}

We noticed that ${vessel}${item.imo ? ` (IMO ${item.imo})` : ""} is currently sailing in Turkish waters.

SB Marine is based in Tuzla / Istanbul and provides 24/7 support to vessels calling at any Turkish port for:

  • Provisions, bonded stores, deck & engine supplies
  • Spare parts sourcing and urgent delivery
  • Safety equipment service & supply (LSA / FFA)
  • Workshop, riding squad and minor repairs
  • Major repairs (in-port, alongside and afloat)
  • Repairs at anchorage / outer anchorage
  • Cash to Master, crew change and husbandry

If you have any current or upcoming requirement for ${vessel}, we would be glad to assist with the most competitive offer and on-time delivery.

Best regards,
${b.contactName}
${b.companyFull}
Phone / WhatsApp: ${b.phone}
WhatsApp: ${b.whatsappUrl}
Web: ${b.website}
Email: ${b.fromEmail}
${b.address}

If you do not wish to receive further emails, unsubscribe here:
${unsub}
`;

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
  <div style="max-width:620px;margin:0 auto;padding:24px;background:#ffffff;">
    <p style="font-size:15px;margin:0 0 16px;">${escapeHtml(greeting)}</p>

    <p style="font-size:14px;line-height:1.6;margin:0 0 14px;">
      We noticed that <strong>${escapeHtml(vessel)}</strong>${item.imo ? ` (IMO ${escapeHtml(item.imo)})` : ""} is currently sailing in <strong>Turkish waters</strong>.
    </p>

    <p style="font-size:14px;line-height:1.6;margin:0 0 10px;">
      <strong>SB Marine</strong> is based in <em>Tuzla / Istanbul</em> and provides 24/7 support to vessels calling at any Turkish port for:
    </p>
    <ul style="font-size:14px;line-height:1.6;margin:0 0 16px;padding-left:20px;color:#374151;">
      <li>Provisions, bonded stores, deck &amp; engine supplies</li>
      <li>Spare parts sourcing and urgent delivery</li>
      <li>Safety equipment service &amp; supply (LSA / FFA)</li>
      <li>Workshop, riding squad and minor repairs</li>
      <li>Major repairs (in-port, alongside and afloat)</li>
      <li>Repairs at anchorage / outer anchorage</li>
      <li>Cash to Master, crew change and husbandry</li>
    </ul>

    <p style="font-size:14px;line-height:1.6;margin:0 0 20px;">
      If you have any current or upcoming requirement for <strong>${escapeHtml(vessel)}</strong>, we would be glad to assist with the most competitive offer and on-time delivery.
    </p>

    <p style="font-size:14px;margin:0 0 4px;">Best regards,</p>
    <p style="font-size:14px;font-weight:bold;margin:0;">${escapeHtml(b.contactName)}</p>
    <p style="font-size:13px;color:#374151;margin:2px 0 12px;">${escapeHtml(b.companyFull)}</p>

    <table cellpadding="0" cellspacing="0" style="font-size:13px;color:#374151;line-height:1.6;">
      <tr><td style="padding-right:8px;color:#6b7280;">Phone:</td><td>${escapeHtml(b.phone)}</td></tr>
      <tr><td style="padding-right:8px;color:#6b7280;">WhatsApp:</td><td><a href="${b.whatsappUrl}" style="color:#0ea5e9;text-decoration:none;">${b.whatsappUrl}</a></td></tr>
      <tr><td style="padding-right:8px;color:#6b7280;">Web:</td><td><a href="https://${b.website}" style="color:#0ea5e9;text-decoration:none;">${b.website}</a></td></tr>
      <tr><td style="padding-right:8px;color:#6b7280;">Email:</td><td><a href="mailto:${b.fromEmail}" style="color:#0ea5e9;text-decoration:none;">${b.fromEmail}</a></td></tr>
      <tr><td style="padding-right:8px;color:#6b7280;">Address:</td><td>${escapeHtml(b.address)}</td></tr>
    </table>

    <div style="margin-top:24px;border-top:1px solid #e5e7eb;padding-top:20px;">
      <a href="${b.catalogLinkUrl}" style="display:block;text-decoration:none;" target="_blank" rel="noopener">
        <img src="${b.catalogImageUrl}" alt="SB Marine — Safety, Services & Ship Supply Catalog" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;border-radius:6px;" />
      </a>
    </div>

    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;text-align:center;">
      <p style="font-size:11px;color:#9ca3af;line-height:1.5;margin:0;">
        You received this email because your company is associated with a vessel currently in Turkish waters.<br/>
        <a href="${unsub}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a> from future emails.
      </p>
    </div>
  </div>
</body></html>`;

  return { subject, text, html };
}
