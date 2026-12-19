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

/** The Message templates page of one WhatsApp Business Account. */
export function templateManagerUrl(wabaId?: string | null): string {
  const id = (wabaId ?? "").trim();
  return id
    ? `${MANAGER}/message_templates?asset_id=${encodeURIComponent(id)}`
    : `${MANAGER}/message_templates`;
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
