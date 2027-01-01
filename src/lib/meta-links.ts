// Where to send somebody when Meta will not let us do it for them.
//
// Creating a template through the API needs the number's access token to
// manage the WhatsApp Business Account it sits on. When it does not —
// the System User was never given the account, the business is a
// different one, the number is a test number — there is nothing this app
// can do about it, and no amount of wording makes that a fixable error
// message.
//
// What is fixable is the next step. WhatsApp Manager will create the
// same template in a browser, for anybody with access to the business,
// and it takes about a minute. So instead of an error, the screen
// becomes a short set of instructions, a link that opens the right page
// of the right account, and the exact words to paste.
//
// Pure, so the links and the copy can be tested. Nothing here fetches.

const MANAGER = "https://business.facebook.com/latest/whatsapp_manager";

/**
 * The Message templates page of one WhatsApp Business Account. With the
 * portfolio's id when known, so somebody in several business portfolios
 * lands in the right one rather than the last one they used.
 */
export function templateManagerUrl(wabaId?: string | null, businessId?: string | null): string {
  const id = (wabaId ?? "").trim();
  const business = (businessId ?? "").trim();
  const params = [
    business ? `business_id=${encodeURIComponent(business)}` : "",
    id ? `asset_id=${encodeURIComponent(id)}` : "",
  ].filter(Boolean);
  return params.length ? `${MANAGER}/message_templates?${params.join("&")}` : `${MANAGER}/message_templates`;
}

/** The Flows page, which is what this app calls WhatsApp forms. */
export function flowManagerUrl(wabaId?: string | null): string {
  const id = (wabaId ?? "").trim();
  return id ? `${MANAGER}/flows?asset_id=${encodeURIComponent(id)}` : `${MANAGER}/flows`;
}

/** The fields WhatsApp Manager asks for, in the order its form asks. */
export interface TemplateHandover {
  name: string;
  category: string;
  language: string;
  header?: string;
  body: string;
  footer?: string;
  buttons: string[];
}

/**
 * The template as something to paste, field by field.
 *
 * Field by field rather than one block of text on purpose: WhatsApp
 * Manager has a separate box for each of these, and a single blob would
 * have to be picked apart by hand. The name especially — a template
 * created under a different name is one this app will never find again
 * when it syncs.
 */
export function templateHandoverFields(
  spec: TemplateHandover
): Array<{ label: string; value: string; hint?: string }> {
  const fields: Array<{ label: string; value: string; hint?: string }> = [
    {
      label: "Name",
      value: spec.name,
      hint: "Must match exactly, or Sync will not find it.",
    },
    { label: "Category", value: spec.category },
    { label: "Language", value: spec.language },
  ];

  if (spec.header?.trim()) {
    fields.push({ label: "Header", value: spec.header.trim() });
  }

  fields.push({
    label: "Body",
    value: spec.body,
    hint: "Paste it whole. The {{1}} placeholders go across as they are.",
  });

  if (spec.footer?.trim()) {
    fields.push({ label: "Footer", value: spec.footer.trim() });
  }

  spec.buttons
    .map((button) => button.trim())
    .filter(Boolean)
    .forEach((button, index) => {
      fields.push({ label: `Button ${index + 1}`, value: button });
    });

  return fields;
}

// --- who owns a WhatsApp account ----------------------------------------------

/** The portfolio's own settings page for this WhatsApp account. */
export function portfolioUrl(businessId: string, wabaId?: string | null): string {
  const business = encodeURIComponent(businessId);
  return wabaId
    ? `https://business.facebook.com/settings/whatsapp-business-accounts/${encodeURIComponent(wabaId)}?business_id=${business}`
    : `https://business.facebook.com/settings/?business_id=${business}`;
}

export interface BusinessRef {
  id: string;
  name: string | null;
}

export interface WabaOwner {
  /** The WhatsApp Business Account's own name. */
  wabaName: string | null;
  /** The business portfolio that owns the account. */
  owner: BusinessRef | null;
  /** The business it is run on behalf of, when that is someone else. */
  onBehalfOf: BusinessRef | null;
}

function businessRef(raw: unknown): BusinessRef | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === "string" || typeof row.id === "number" ? String(row.id) : "";
  if (!id) return null;
  return { id, name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : null };
}

/**
 * Meta's answer for ?fields=name,owner_business_info,on_behalf_of_business_info.
 * Asked because a number can sit in a portfolio its owner has forgotten —
 * one made during an old setup, or an agency's — and Business Suite only
 * shows the portfolio you are currently in.
 */
export function readWabaOwner(raw: unknown): WabaOwner {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const owner = businessRef(row.owner_business_info);
  const onBehalfOf = businessRef(row.on_behalf_of_business_info);
  return {
    wabaName: typeof row.name === "string" && row.name.trim() ? row.name.trim() : null,
    owner,
    // The same business twice says nothing; only a different one is worth a line.
    onBehalfOf: onBehalfOf && onBehalfOf.id !== owner?.id ? onBehalfOf : null,
  };
}
