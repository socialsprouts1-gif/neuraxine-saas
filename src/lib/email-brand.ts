// Whose name an email goes out under.
//
// A workspace that signed up through an agency's door belongs to that
// agency as far as its customer can tell. Trial reminders, receipts and
// sign-in mail all said "Neura Chat" in the From line, the heading and the
// buttons, which told every one of those customers who the agency buys
// from. Pure, so the swap can be tested.

import type { EmailBrand } from "./email-templates.ts";

export interface AgencyForEmail {
  name: string;
  domain: string | null;
  logoUrl: string;
  supportEmail: string;
}

/**
 * The platform's email look, with the agency's name, address, logo and
 * reply address in place of the platform's. A blank agency field keeps
 * nothing of the platform's that names it: no platform logo, and the
 * platform's own link only when the agency has no domain of its own.
 */
export function agencyEmailBrand(base: EmailBrand, agency: AgencyForEmail): EmailBrand {
  const domain = String(agency.domain ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return {
    ...base,
    name: agency.name.trim() || base.name,
    appUrl: domain ? `https://${domain}` : base.appUrl,
    supportEmail: agency.supportEmail.trim() || base.supportEmail,
    logoUrl: agency.logoUrl.trim() || null,
  };
}

/** Just the address out of `Name <address>` or a bare address. */
export function emailAddressOf(from: string): string {
  const match = /<([^>]+)>/.exec(from);
  return (match ? match[1] : from).trim();
}

/**
 * The From line with a different display name on the same address.
 *
 * Only the name changes: the address has to stay on the domain the mail
 * service verified, or the message is refused or filed as spam.
 */
export function fromWithName(from: string, name: string): string {
  const address = emailAddressOf(from);
  const clean = name.replace(/["<>\r\n]/g, "").trim();
  return clean ? `"${clean}" <${address}>` : from;
}
