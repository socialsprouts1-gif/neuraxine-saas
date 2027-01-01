import "server-only";

import { assertUsableAccessToken } from "@/lib/access-token";
import {
  isMarketingCategory,
  markNotSignedUp,
  markSignedUp,
  shouldTryMarketingApi,
} from "@/lib/marketing-route";

// Pin the Graph API version in one place — every call goes through
// META_GRAPH_BASE_URL rather than hardcoding "v21.0" per call site.
export const META_API_VERSION = "v21.0";
export const META_GRAPH_BASE_URL = `https://graph.facebook.com/${META_API_VERSION}`;

export class MetaApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown) {
    super(`Meta Graph API error (${status}): ${JSON.stringify(body)}`);
    this.name = "MetaApiError";
    this.status = status;
    this.body = body;
  }
}

export interface MetaTemplateComponent {
  type: "header" | "body" | "button";
  sub_type?: "quick_reply" | "url" | "catalog" | "flow";
  index?: number;
  parameters?: Array<Record<string, unknown>>;
}

export interface MetaReplyButton {
  id: string;
  title: string;
}

export interface MetaSendMessageResponse {
  messaging_product: "whatsapp";
  contacts: Array<{ input: string; wa_id: string }>;
  messages: Array<{ id: string }>;
}

interface MetaMediaResponse {
  url: string;
  mime_type: string;
  sha256: string;
  file_size: number;
  id: string;
}

/**
 * The Marketing Messages API, on a newer Graph version than the rest.
 *
 * The endpoint is younger than the version everything else is pinned to,
 * and an older version answers "unknown path" for it — which the fallback
 * would read as "not signed up" for every number for ever.
 */
const MARKETING_GRAPH_BASE_URL = "https://graph.facebook.com/v23.0";

async function postToMessagesEndpoint(
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>,
  endpoint: "messages" | "marketing_messages" = "messages"
): Promise<MetaSendMessageResponse> {
  // A token with a smart quote or an em dash makes fetch throw a ByteString
  // TypeError that names a character index and nothing else. Fail with a
  // sentence instead, before the request is built.
  assertUsableAccessToken(accessToken);

  const base = endpoint === "marketing_messages" ? MARKETING_GRAPH_BASE_URL : META_GRAPH_BASE_URL;
  const response = await fetch(`${base}/${phoneNumberId}/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new MetaApiError(response.status, data);
  }
  return data as MetaSendMessageResponse;
}

export function sendTextMessage(
  phoneNumberId: string,
  to: string,
  body: string,
  accessToken: string
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "text",
    text: { body },
  });
}

/**
 * Blue ticks on a customer's message, and the typing dots under it.
 *
 * One call does both: Meta marks the message read and shows "typing…"
 * until our next message lands or 25 seconds pass, whichever is first.
 * Needs the id of a message the customer sent — the dots hang off it.
 */
export async function showTyping(
  phoneNumberId: string,
  messageId: string,
  accessToken: string
): Promise<void> {
  await postToMessagesEndpoint(phoneNumberId, accessToken, {
    status: "read",
    message_id: messageId,
    typing_indicator: { type: "text" },
  });
}

/** An emoji on one of the customer's messages, the way a person reacts on WhatsApp. */
export function sendReaction(
  phoneNumberId: string,
  to: string,
  messageId: string,
  emoji: string,
  accessToken: string
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    recipient_type: "individual",
    to,
    type: "reaction",
    reaction: { message_id: messageId, emoji },
  });
}

export interface TemplateSendOptions {
  /**
   * The template's category, as Meta approved it. A MARKETING template is
   * sent through Meta's Marketing Messages API when the business has signed
   * up for it, and through the ordinary endpoint otherwise.
   */
  category?: string | null;
}

export async function sendTemplateMessage(
  phoneNumberId: string,
  to: string,
  templateName: string,
  language: string,
  components: MetaTemplateComponent[],
  accessToken: string,
  options: TemplateSendOptions = {}
): Promise<MetaSendMessageResponse> {
  const payload = {
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      components,
    },
  };

  if (!isMarketingCategory(options.category) || !shouldTryMarketingApi(phoneNumberId)) {
    return postToMessagesEndpoint(phoneNumberId, accessToken, payload);
  }

  // See marketing-route.ts for why this tries one road and then the other.
  try {
    const sent = await postToMessagesEndpoint(
      phoneNumberId,
      accessToken,
      { recipient_type: "individual", ...payload },
      "marketing_messages"
    );
    markSignedUp(phoneNumberId);
    return sent;
  } catch (error) {
    // No answer is not a refusal: it may have been delivered.
    if (!(error instanceof MetaApiError)) throw error;
    const sent = await postToMessagesEndpoint(phoneNumberId, accessToken, payload);
    markNotSignedUp(phoneNumberId);
    return sent;
  }
}

// Interactive reply buttons — what a chatbot flow node with choices
// renders as. Meta caps this at 3 buttons with 20-character titles and
// rejects the whole message if either is exceeded, so both are enforced
// here rather than discovered as a 400 at runtime.
export const MAX_REPLY_BUTTONS = 3;
export const MAX_BUTTON_TITLE_LENGTH = 20;

/** Optional media header and footer line on a reply-button message. */
export interface MetaButtonExtras {
  header?: { type: "image" | "video"; link: string };
  footer?: string;
}

export function sendInteractiveButtons(
  phoneNumberId: string,
  to: string,
  body: string,
  buttons: MetaReplyButton[],
  accessToken: string,
  extras: MetaButtonExtras = {}
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "button",
      ...(extras.header
        ? { header: { type: extras.header.type, [extras.header.type]: { link: extras.header.link } } }
        : {}),
      body: { text: body },
      ...(extras.footer ? { footer: { text: extras.footer.slice(0, 60) } } : {}),
      action: {
        buttons: buttons.slice(0, MAX_REPLY_BUTTONS).map((button) => ({
          type: "reply",
          reply: {
            id: button.id,
            title: button.title.slice(0, MAX_BUTTON_TITLE_LENGTH),
          },
        })),
      },
    },
  });
}

export interface MetaListRow {
  id: string;
  title: string;
  description?: string;
}

export interface MetaListSection {
  title: string;
  rows: MetaListRow[];
}

// Interactive list menus. Meta caps a list at 10 rows across all sections,
// row titles at 24 characters and descriptions at 72; exceeding any of them
// rejects the whole message, so all three are clamped here.
export const MAX_LIST_ROWS = 10;

export function sendInteractiveList(
  phoneNumberId: string,
  to: string,
  body: string,
  buttonText: string,
  sections: MetaListSection[],
  accessToken: string,
  options: { header?: string; footer?: string } = {}
): Promise<MetaSendMessageResponse> {
  let remaining = MAX_LIST_ROWS;
  const clamped = sections
    .map((section) => {
      const rows = section.rows.slice(0, Math.max(0, remaining)).map((row) => ({
        id: row.id,
        title: row.title.slice(0, 24),
        ...(row.description ? { description: row.description.slice(0, 72) } : {}),
      }));
      remaining -= rows.length;
      return { title: section.title.slice(0, 24), rows };
    })
    .filter((section) => section.rows.length > 0);

  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "list",
      ...(options.header ? { header: { type: "text", text: options.header } } : {}),
      body: { text: body },
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: { button: buttonText.slice(0, 20), sections: clamped },
    },
  });
}

export type MetaMediaType = "image" | "video" | "document" | "audio";

export function sendMediaMessage(
  phoneNumberId: string,
  to: string,
  mediaType: MetaMediaType,
  link: string,
  accessToken: string,
  options: { caption?: string; filename?: string } = {}
): Promise<MetaSendMessageResponse> {
  // Audio takes no caption and only documents take a filename — sending
  // either where it is not allowed is a 400 rather than a silent ignore.
  const media: Record<string, unknown> = { link };
  if (options.caption && mediaType !== "audio") media.caption = options.caption;
  if (options.filename && mediaType === "document") media.filename = options.filename;

  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: mediaType,
    [mediaType]: media,
  });
}

/**
 * A pin on a map.
 *
 * The coordinates are the message; the name and the address are labels
 * WhatsApp draws on the card. Both are optional, and both are worth
 * sending — a pin with no name is a dot somebody has to guess at.
 */
export function sendLocationMessage(
  phoneNumberId: string,
  to: string,
  location: { latitude: number; longitude: number; name?: string; address?: string },
  accessToken: string
): Promise<MetaSendMessageResponse> {
  const payload: Record<string, unknown> = {
    latitude: location.latitude,
    longitude: location.longitude,
  };
  if (location.name?.trim()) payload.name = location.name.trim();
  if (location.address?.trim()) payload.address = location.address.trim();

  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "location",
    location: payload,
  });
}

/**
 * A contact card — the kind you can tap to save or to call.
 *
 * Meta wants a list even for one, and wants the name broken up: a
 * formatted_name on its own is accepted, but a card with no first name
 * saves to a phone's address book as a blank entry.
 */
export function sendContactCard(
  phoneNumberId: string,
  to: string,
  card: { name: string; phone: string; organisation?: string; email?: string },
  accessToken: string
): Promise<MetaSendMessageResponse> {
  const name = card.name.trim();
  const [first = name, ...rest] = name.split(/\s+/);

  const contact: Record<string, unknown> = {
    name: {
      formatted_name: name,
      first_name: first,
      ...(rest.length ? { last_name: rest.join(" ") } : {}),
    },
    phones: [{ phone: card.phone.trim(), type: "WORK", wa_id: card.phone.replace(/\D/g, "") }],
  };

  if (card.organisation?.trim()) contact.org = { company: card.organisation.trim() };
  if (card.email?.trim()) contact.emails = [{ email: card.email.trim(), type: "WORK" }];

  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "contacts",
    contacts: [contact],
  });
}

// A single button that opens a URL. Distinct from quick replies: the tap
// leaves WhatsApp, so there is no reply event and no path to branch on.
export function sendCtaUrl(
  phoneNumberId: string,
  to: string,
  body: string,
  buttonText: string,
  url: string,
  accessToken: string,
  options: { header?: string; footer?: string } = {}
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "cta_url",
      ...(options.header ? { header: { type: "text", text: options.header } } : {}),
      body: { text: body },
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: {
        name: "cta_url",
        parameters: { display_text: buttonText.slice(0, 20), url },
      },
    },
  });
}

// Resolves a media ID to its short-lived download URL. The URL itself
// still requires the same `Authorization: Bearer` header to fetch.
export interface MetaPhoneNumber {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  code_verification_status?: string;
  platform_type?: string;
  /**
   * Meta's own word for whether the number can send: CONNECTED,
   * PENDING, FLAGGED, RESTRICTED, DISCONNECTED… A number that is present
   * on the account but not CONNECTED looks perfectly connected in every
   * other field, which is exactly how a dead number goes unnoticed.
   */
  status?: string;
  name_status?: string;
}

/**
 * Reads the connected phone number back from Meta.
 *
 * This is the cheapest possible proof that a stored token can actually act on
 * a number: it touches the same object a send touches and needs the same
 * asset assignment, but changes nothing. Without it the only way to test
 * credentials is to send a real message to a real person and read the logs.
 */
export async function getPhoneNumber(
  phoneNumberId: string,
  accessToken: string
): Promise<MetaPhoneNumber> {
  assertUsableAccessToken(accessToken);

  const fields =
    "id,display_phone_number,verified_name,quality_rating,code_verification_status,platform_type,status,name_status";
  const response = await fetch(
    `${META_GRAPH_BASE_URL}/${phoneNumberId}?fields=${fields}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" }
  );

  const data = await response.json();
  if (!response.ok) {
    throw new MetaApiError(response.status, data);
  }
  return data as MetaPhoneNumber;
}

export async function getMediaUrl(mediaId: string, accessToken: string): Promise<string> {
  const response = await fetch(`${META_GRAPH_BASE_URL}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const data = await response.json();
  if (!response.ok) {
    throw new MetaApiError(response.status, data);
  }
  return (data as MetaMediaResponse).url;
}

// Error classification lives in its own module because it is pure — no fetch,
// no env, no server-only — which is what makes it testable. Re-exported here
// so call sites keep a single Meta import.
export {
  InvalidAccessTokenError,
  assertUsableAccessToken,
} from "@/lib/access-token";

export {
  describeMetaError,
  isMetaAuthError,
  metaErrorDetail,
  type MetaErrorDetail,
} from "@/lib/meta-errors";

// --- message templates ----------------------------------------------------

export interface MetaTemplateSummary {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components?: unknown[];
  rejected_reason?: string;
}

async function graph(
  path: string,
  accessToken: string,
  init?: { method?: string; body?: unknown }
): Promise<unknown> {
  assertUsableAccessToken(accessToken);

  const response = await fetch(`${META_GRAPH_BASE_URL}/${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new MetaApiError(response.status, data);
  return data;
}

/** How big a sample file Meta will take for a template header. */
const MAX_TEMPLATE_SAMPLE_BYTES = 16 * 1024 * 1024;

/**
 * Uploads a file to Meta and returns the handle a template header needs.
 *
 * A media header's `example.header_handle` is not a URL. Meta will not fetch
 * a link — it wants a handle from the Resumable Upload API, produced by
 * sending the actual bytes to an app-scoped upload session. Passing a URL
 * there is accepted by the request and then refused as "Invalid parameter
 * (code 100)", which names no field and reads like the whole template is
 * malformed.
 *
 * Two calls: open a session against the app, then POST the bytes to it. The
 * second uses `Authorization: OAuth` — not Bearer — which is particular to
 * this endpoint and silently 400s if you use the usual header.
 */
export async function uploadTemplateHeaderSample(
  appId: string,
  accessToken: string,
  fileUrl: string
): Promise<string> {
  assertUsableAccessToken(accessToken);

  const source = await fetch(fileUrl, { cache: "no-store" });
  if (!source.ok) {
    throw new Error(
      `The sample file could not be downloaded (${source.status}). Meta has to receive the file itself, so the URL must be publicly reachable.`
    );
  }

  const bytes = new Uint8Array(await source.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error("The sample file is empty.");
  }
  if (bytes.byteLength > MAX_TEMPLATE_SAMPLE_BYTES) {
    throw new Error(
      `The sample file is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; Meta allows 16 MB.`
    );
  }

  // Meta matches this against the template's declared format, so a wrong or
  // missing type is rejected even when the file itself is fine.
  const fileType = (source.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!fileType) {
    throw new Error("The sample file was served without a content type, so Meta cannot accept it.");
  }

  const start = new URLSearchParams({
    file_length: String(bytes.byteLength),
    file_type: fileType,
    access_token: accessToken,
  });

  const sessionResponse = await fetch(`${META_GRAPH_BASE_URL}/${appId}/uploads?${start}`, {
    method: "POST",
  });
  const session = await sessionResponse.json().catch(() => ({}));
  if (!sessionResponse.ok) throw new MetaApiError(sessionResponse.status, session);

  const sessionId = (session as { id?: string }).id;
  if (!sessionId) throw new Error("Meta opened no upload session for that file.");

  const uploadResponse = await fetch(`${META_GRAPH_BASE_URL}/${sessionId}`, {
    method: "POST",
    headers: {
      // OAuth, not Bearer. This endpoint is the exception.
      Authorization: `OAuth ${accessToken}`,
      file_offset: "0",
      "Content-Type": "application/octet-stream",
    },
    body: bytes,
  });

  const uploaded = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok) throw new MetaApiError(uploadResponse.status, uploaded);

  const handle = (uploaded as { h?: string }).h;
  if (!handle) throw new Error("Meta accepted the upload but returned no file handle.");

  return handle;
}

/**
 * Submits a template for review. Meta returns immediately with a PENDING
 * status; approval takes anywhere from a minute to a day, which is why the
 * sync below exists rather than a callback.
 */
export async function createMessageTemplate(
  wabaId: string,
  accessToken: string,
  payload: {
    name: string;
    language: string;
    category: string;
    components: unknown[];
  }
): Promise<{ id: string; status: string; category: string }> {
  const data = (await graph(`${wabaId}/message_templates`, accessToken, {
    method: "POST",
    body: payload,
  })) as { id: string; status?: string; category?: string };

  return {
    id: data.id,
    status: data.status ?? "PENDING",
    category: data.category ?? payload.category,
  };
}

export interface WabaDetails {
  id: string;
  name?: string;
  /** PENDING / APPROVED / REJECTED — an unapproved account is restricted. */
  account_review_status?: string;
  business_verification_status?: string;
  /** Meta distinguishes accounts onboarded from the WhatsApp Business app. */
  ownership_type?: string;
  country?: string;
  currency?: string;
}

/**
 * The account's own standing with Meta.
 *
 * Reachability and a green number say nothing about whether the account may
 * create templates: review status and business verification are account-level
 * gates, and Meta reports a refusal from them as a bare code 100 that names
 * no field. Reading them turns a dead end into a sentence.
 */
export async function getWabaDetails(
  wabaId: string,
  accessToken: string
): Promise<WabaDetails> {
  const fields =
    "id,name,account_review_status,business_verification_status,ownership_type,country,currency";
  return (await graph(`${wabaId}?fields=${fields}`, accessToken)) as WabaDetails;
}

/**
 * How many new customers a day this number may start conversations
 * with: TIER_250, TIER_2K, TIER_10K, TIER_100K or TIER_UNLIMITED.
 *
 * Asked on its own, never folded into getPhoneNumber's field list: a
 * field Meta does not know fails the whole request, and Meta has renamed
 * this one (messaging_limit_tier is the old name). Null when neither
 * name is answered.
 */
export async function getMessagingLimit(
  phoneNumberId: string,
  accessToken: string
): Promise<string | null> {
  for (const field of ["whatsapp_business_manager_messaging_limit", "messaging_limit_tier"]) {
    try {
      const data = (await graph(`${phoneNumberId}?fields=${field}`, accessToken)) as Record<
        string,
        unknown
      >;
      const value = data[field];
      if (typeof value === "string" && value.trim()) return value.trim();
      // Some versions answer with an object holding the tier.
      if (value && typeof value === "object") {
        const tier = (value as Record<string, unknown>).current_limit ?? (value as Record<string, unknown>).tier;
        if (typeof tier === "string" && tier.trim()) return tier.trim();
      }
    } catch {
      // Try the other name; a refusal here says nothing about the number.
    }
  }
  return null;
}

/**
 * Whether the account has a payment method on file. Without one Meta
 * refuses every template message; replies inside a customer's 24-hour
 * window still go. Null when Meta would not say.
 */
export async function getPaymentMethod(
  wabaId: string,
  accessToken: string
): Promise<boolean | null> {
  try {
    const data = (await graph(`${wabaId}?fields=primary_funding_id`, accessToken)) as {
      primary_funding_id?: unknown;
    };
    return typeof data.primary_funding_id === "string" && data.primary_funding_id.trim() !== "";
  } catch {
    return null;
  }
}

/**
 * The questions customers can tap in an empty chat (ice breakers), with
 * the /commands list and the welcome-message switch that share a setting
 * with them. Raw: read with readAutomation in conversation-starters.
 */
export async function getConversationalAutomation(
  phoneNumberId: string,
  accessToken: string
): Promise<unknown> {
  return graph(`${phoneNumberId}?fields=conversational_automation`, accessToken);
}

/** Writes all three together: questions, commands and the welcome switch. */
export async function setConversationalAutomation(
  phoneNumberId: string,
  accessToken: string,
  body: {
    prompts: string[];
    commands: { command_name: string; command_description: string }[];
    enable_welcome_message: boolean;
  }
): Promise<void> {
  await graph(`${phoneNumberId}/conversational_automation`, accessToken, {
    method: "POST",
    body,
  });
}

/**
 * Whether this WhatsApp account has signed up for Meta's Marketing
 * Messages API. Asked on the newer Graph version the endpoint lives on;
 * read with readMarketingStatus, which copes with whatever shape comes back.
 */
export async function getMarketingMessagesStatus(
  wabaId: string,
  accessToken: string
): Promise<unknown> {
  assertUsableAccessToken(accessToken);
  const response = await fetch(
    `${MARKETING_GRAPH_BASE_URL}/${wabaId}?fields=marketing_messages_onboarding_status`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new MetaApiError(response.status, data);
  return data;
}

/**
 * Which business portfolio owns this WhatsApp account. Asked because a
 * number can sit in a portfolio its owner has forgotten — one made during
 * a past setup, or an agency's — and Business Suite only shows the
 * portfolio you are currently in.
 */
export async function getWabaOwnerInfo(wabaId: string, accessToken: string): Promise<unknown> {
  return graph(`${wabaId}?fields=name,owner_business_info,on_behalf_of_business_info`, accessToken);
}

/** One Meta app that receives this account's incoming messages. */
export interface WebhookSubscriber {
  appId: string;
  appName?: string;
  /** Set when that app asked for this account's events at a different address. */
  overrideCallback?: string | null;
}

/**
 * Which Meta apps this WhatsApp account passes its incoming messages to.
 *
 * Meta sends a customer's message only to the apps on this list. A number
 * can send perfectly, show green everywhere, and still never deliver a
 * single reply to us because the account dropped off it — removing the
 * app's access in Business settings, reconnecting the account somewhere
 * else, or a manual connection that never joined it in the first place.
 */
export async function listWebhookSubscribers(
  wabaId: string,
  accessToken: string
): Promise<WebhookSubscriber[]> {
  const data = (await graph(`${wabaId}/subscribed_apps`, accessToken)) as {
    data?: {
      whatsapp_business_api_data?: { id?: string; name?: string };
      override_callback_uri?: string;
    }[];
  };
  return (data.data ?? [])
    .map((entry) => ({
      appId: String(entry.whatsapp_business_api_data?.id ?? ""),
      appName: entry.whatsapp_business_api_data?.name,
      overrideCallback: entry.override_callback_uri ?? null,
    }))
    .filter((entry) => entry.appId);
}

/** Adds the token's own app to that list. Safe to repeat. */
export async function subscribeToWebhooks(wabaId: string, accessToken: string): Promise<void> {
  await graph(`${wabaId}/subscribed_apps`, accessToken, { method: "POST" });
}

export interface WabaPhoneNumber {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
}

/**
 * The numbers on a WhatsApp Business Account.
 *
 * Used to prove a connection's waba_id and phone_number_id belong together.
 * They are independent fields on the row and only templates and flows read
 * the WABA — so a wrong one passes every send, every webhook and the
 * connection test itself, and first surfaces as an incomprehensible refusal
 * the first time someone writes a template.
 */
export async function listWabaPhoneNumbers(
  wabaId: string,
  accessToken: string
): Promise<WabaPhoneNumber[]> {
  const data = (await graph(
    `${wabaId}/phone_numbers?limit=100&fields=id,display_phone_number,verified_name`,
    accessToken
  )) as { data?: WabaPhoneNumber[] };
  return data.data ?? [];
}

/** Every template on the account, for reconciling status after review. */
export async function listMessageTemplates(
  wabaId: string,
  accessToken: string
): Promise<MetaTemplateSummary[]> {
  const data = (await graph(
    `${wabaId}/message_templates?limit=200&fields=id,name,language,status,category,components,rejected_reason`,
    accessToken
  )) as { data?: MetaTemplateSummary[] };

  return data.data ?? [];
}

export async function deleteMessageTemplate(
  wabaId: string,
  accessToken: string,
  name: string
): Promise<void> {
  await graph(
    `${wabaId}/message_templates?name=${encodeURIComponent(name)}`,
    accessToken,
    { method: "DELETE" }
  );
}

// --- flows ----------------------------------------------------------------

export interface MetaFlowSummary {
  id: string;
  name: string;
  status: string;
  categories?: string[];
  validation_errors?: MetaFlowValidationError[];
  preview?: { preview_url: string; expires_at?: string };
}

export interface MetaFlowValidationError {
  error: string;
  error_type?: string;
  message: string;
  line_start?: number;
  column_start?: number;
  pointers?: Array<{ path?: string }>;
}

/**
 * Creates a flow. It starts as a draft — a draft can be opened from the
 * preview link and sent to a test number, but not sent to customers.
 */
export async function createFlow(
  wabaId: string,
  accessToken: string,
  payload: { name: string; categories: string[] }
): Promise<{ id: string; validation_errors?: MetaFlowValidationError[] }> {
  return (await graph(`${wabaId}/flows`, accessToken, {
    method: "POST",
    body: payload,
  })) as { id: string; validation_errors?: MetaFlowValidationError[] };
}

export async function updateFlowMetadata(
  flowId: string,
  accessToken: string,
  payload: { name?: string; categories?: string[] }
): Promise<void> {
  await graph(flowId, accessToken, { method: "POST", body: payload });
}

/**
 * Replaces a flow's JSON.
 *
 * This one endpoint is multipart rather than JSON — the document goes up as
 * a file part — so it bypasses the graph() helper. Meta answers 200 with a
 * `validation_errors` array even when it refuses the document, so the caller
 * has to read that rather than trusting the status code.
 */
export async function updateFlowJson(
  flowId: string,
  accessToken: string,
  flowJson: unknown
): Promise<{ success: boolean; validation_errors?: MetaFlowValidationError[] }> {
  assertUsableAccessToken(accessToken);

  const body = new FormData();
  body.append("name", "flow.json");
  body.append("asset_type", "FLOW_JSON");
  body.append("messaging_product", "whatsapp");
  body.append(
    "file",
    new Blob([JSON.stringify(flowJson, null, 2)], { type: "application/json" }),
    "flow.json"
  );

  const response = await fetch(`${META_GRAPH_BASE_URL}/${flowId}/assets`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new MetaApiError(response.status, data);
  return data as { success: boolean; validation_errors?: MetaFlowValidationError[] };
}

/** Publishing is one-way: a published flow can be deprecated, never edited. */
export async function publishFlow(flowId: string, accessToken: string): Promise<void> {
  await graph(`${flowId}/publish`, accessToken, { method: "POST" });
}

export async function deprecateFlow(flowId: string, accessToken: string): Promise<void> {
  await graph(`${flowId}/deprecate`, accessToken, { method: "POST" });
}

/** Only a draft can be deleted; a published flow has to be deprecated. */
export async function deleteFlow(flowId: string, accessToken: string): Promise<void> {
  await graph(flowId, accessToken, { method: "DELETE" });
}

const FLOW_FIELDS = "id,name,status,categories,validation_errors";

export async function getFlow(
  flowId: string,
  accessToken: string,
  options: { withPreview?: boolean } = {}
): Promise<MetaFlowSummary> {
  const fields = options.withPreview
    ? `${FLOW_FIELDS},preview.invalidate(false)`
    : FLOW_FIELDS;
  return (await graph(`${flowId}?fields=${fields}`, accessToken)) as MetaFlowSummary;
}

export async function listFlows(
  wabaId: string,
  accessToken: string
): Promise<MetaFlowSummary[]> {
  const data = (await graph(`${wabaId}/flows?limit=200&fields=${FLOW_FIELDS}`, accessToken)) as {
    data?: MetaFlowSummary[];
  };
  return data.data ?? [];
}

/**
 * Sends the message that opens a flow.
 *
 * `mode: "draft"` is what makes an unpublished flow testable — Meta accepts
 * it only for numbers on the account, which is exactly the audience you want
 * while still building.
 */
export function sendFlowMessage(
  phoneNumberId: string,
  to: string,
  accessToken: string,
  options: {
    flowId: string;
    flowToken: string;
    cta: string;
    body: string;
    firstScreen: string;
    header?: string;
    footer?: string;
    draft?: boolean;
    flowMessageVersion?: string;
  }
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "flow",
      ...(options.header ? { header: { type: "text", text: options.header } } : {}),
      body: { text: options.body },
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: {
        name: "flow",
        parameters: {
          flow_message_version: options.flowMessageVersion ?? "3",
          flow_token: options.flowToken,
          flow_id: options.flowId,
          flow_cta: options.cta,
          flow_action: "navigate",
          flow_action_payload: { screen: options.firstScreen },
          ...(options.draft ? { mode: "draft" } : {}),
        },
      },
    },
  });
}

// Reading a flow submission is pure — no fetch, no env, no server-only —
// which is what makes it testable. Re-exported here so call sites keep a
// single Meta import.
export { readFlowReply } from "@/lib/flow-reply";


/**
 * Registers a business number for the Cloud API.
 *
 * A number can sit on a WhatsApp Business Account, show every credential
 * as valid, and still be unregistered — in which case WhatsApp tells
 * everyone who opens the chat that the person is "not on WhatsApp", and no
 * message reaches it. Registration is what turns the number on.
 *
 * The PIN is the account's two-step verification PIN, set in Meta under
 * WhatsApp → Two-step verification. Meta allows ten attempts per number
 * per 72 hours and then locks registration for the rest of the window.
 */
export async function registerPhoneNumber(
  phoneNumberId: string,
  accessToken: string,
  pin: string
): Promise<void> {
  await graph(`${phoneNumberId}/register`, accessToken, {
    method: "POST",
    body: { messaging_product: "whatsapp", pin },
  });
}

// ---------------------------------------------------------------- commerce
//
// The commerce catalogue lives on the WhatsApp Business Account, not the
// phone number, and product messages carry its id plus each item's
// retailer_id — the SKU as Meta's Commerce Manager knows it, which is not
// necessarily the SKU the business uses internally.
//
// Nothing here writes to the catalogue. Creating catalogue products needs
// catalog_management, a permission this app has not been granted, and
// pretending otherwise would fail on the first product with an error about
// scopes. Products are managed in Commerce Manager and read from here,
// which is how the rest of the market works too.

export interface MetaCatalog {
  id: string;
  name: string;
  /** How many items Meta says are in it. */
  productCount: number | null;
}

/**
 * The catalogues attached to a WABA.
 *
 * Usually exactly one. More than one is possible and Meta gives no way to
 * mark a default, so the caller picks and we store the choice.
 */
export async function listWabaCatalogs(
  wabaId: string,
  accessToken: string
): Promise<MetaCatalog[]> {
  const data = (await graph(
    `${wabaId}/product_catalogs?fields=id,name,product_count`,
    accessToken
  )) as { data?: Array<{ id: string; name?: string; product_count?: number }> };

  return (data.data ?? []).map((entry) => ({
    id: entry.id,
    name: entry.name ?? entry.id,
    productCount: typeof entry.product_count === "number" ? entry.product_count : null,
  }));
}

export interface MetaCatalogProduct {
  /** Meta's own id for the item. */
  id: string;
  /** The SKU a product message must reference. */
  retailerId: string;
  name: string;
  description: string | null;
  /** Formatted by Meta, e.g. "₹1,299.00" — it has no minor-unit field. */
  price: string | null;
  currency: string | null;
  availability: string | null;
  imageUrl: string | null;
  url: string | null;
}

/**
 * The items in a catalogue.
 *
 * `price` comes back as a formatted string rather than a number, so the
 * caller parses it. Meta offers no minor-unit field on this edge.
 */
export async function listCatalogProducts(
  catalogId: string,
  accessToken: string,
  limit = 200
): Promise<MetaCatalogProduct[]> {
  const fields = [
    "id",
    "retailer_id",
    "name",
    "description",
    "price",
    "currency",
    "availability",
    "image_url",
    "url",
  ].join(",");

  const data = (await graph(
    `${catalogId}/products?fields=${fields}&limit=${Math.min(limit, 500)}`,
    accessToken
  )) as {
    data?: Array<{
      id: string;
      retailer_id?: string;
      name?: string;
      description?: string;
      price?: string;
      currency?: string;
      availability?: string;
      image_url?: string;
      url?: string;
    }>;
  };

  return (data.data ?? [])
    // An item without a retailer_id cannot be put in a product message, so
    // importing it would create a row nothing can send.
    .filter((entry) => !!entry.retailer_id)
    .map((entry) => ({
      id: entry.id,
      retailerId: entry.retailer_id!,
      name: entry.name ?? entry.retailer_id!,
      description: entry.description ?? null,
      price: entry.price ?? null,
      currency: entry.currency ?? null,
      availability: entry.availability ?? null,
      imageUrl: entry.image_url ?? null,
      url: entry.url ?? null,
    }));
}

export interface CommerceSettings {
  isCatalogVisible: boolean | null;
  isCartEnabled: boolean | null;
}

/**
 * Whether the storefront and cart are switched on for a number.
 *
 * Worth reading rather than assuming: a catalogue that exists but is not
 * visible looks identical to one that is, right up until a customer cannot
 * find the shop button.
 */
export async function getCommerceSettings(
  phoneNumberId: string,
  accessToken: string
): Promise<CommerceSettings> {
  const data = (await graph(
    `${phoneNumberId}/whatsapp_commerce_settings`,
    accessToken
  )) as { data?: Array<{ is_catalog_visible?: boolean; is_cart_enabled?: boolean }> };

  const settings = data.data?.[0];
  return {
    isCatalogVisible: settings?.is_catalog_visible ?? null,
    isCartEnabled: settings?.is_cart_enabled ?? null,
  };
}

/** Turns the storefront icon and the cart on or off for a number. */
export async function setCommerceSettings(
  phoneNumberId: string,
  accessToken: string,
  settings: { isCatalogVisible?: boolean; isCartEnabled?: boolean }
): Promise<void> {
  const params = new URLSearchParams();
  if (settings.isCatalogVisible !== undefined) {
    params.set("is_catalog_visible", String(settings.isCatalogVisible));
  }
  if (settings.isCartEnabled !== undefined) {
    params.set("is_cart_enabled", String(settings.isCartEnabled));
  }
  if ([...params.keys()].length === 0) return;

  // Query parameters, not a JSON body — this edge is one of the few that
  // rejects the body form.
  await graph(`${phoneNumberId}/whatsapp_commerce_settings?${params}`, accessToken, {
    method: "POST",
  });
}

/** One product, with its own card in the chat. */
export function sendProductMessage(
  phoneNumberId: string,
  to: string,
  catalogId: string,
  retailerId: string,
  accessToken: string,
  options: { body?: string; footer?: string } = {}
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "product",
      ...(options.body ? { body: { text: options.body } } : {}),
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: { catalog_id: catalogId, product_retailer_id: retailerId },
    },
  });
}

export interface MetaProductSection {
  title: string;
  retailerIds: string[];
}

/** Meta's cap on a multi-product message: 30 items across all sections. */
export const MAX_PRODUCT_ITEMS = 30;

/**
 * Several products, as a browsable list the customer can add to a cart.
 *
 * Unlike the single-product form, the header is required and must be text —
 * Meta rejects the message without one.
 */
export function sendProductListMessage(
  phoneNumberId: string,
  to: string,
  catalogId: string,
  header: string,
  body: string,
  sections: MetaProductSection[],
  accessToken: string,
  options: { footer?: string } = {}
): Promise<MetaSendMessageResponse> {
  let remaining = MAX_PRODUCT_ITEMS;
  const clamped = sections
    .map((section) => {
      const ids = section.retailerIds.slice(0, Math.max(0, remaining));
      remaining -= ids.length;
      return {
        title: section.title.slice(0, 24),
        product_items: ids.map((id) => ({ product_retailer_id: id })),
      };
    })
    .filter((section) => section.product_items.length > 0);

  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "product_list",
      header: { type: "text", text: header.slice(0, 60) },
      body: { text: body },
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: { catalog_id: catalogId, sections: clamped },
    },
  });
}

/** The whole catalogue, as a single "view catalogue" card. */
export function sendCatalogMessage(
  phoneNumberId: string,
  to: string,
  body: string,
  accessToken: string,
  options: { footer?: string; thumbnailRetailerId?: string } = {}
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, {
    to,
    type: "interactive",
    interactive: {
      type: "catalog_message",
      body: { text: body },
      ...(options.footer ? { footer: { text: options.footer } } : {}),
      action: {
        name: "catalog_message",
        ...(options.thumbnailRetailerId
          ? {
              parameters: {
                thumbnail_product_retailer_id: options.thumbnailRetailerId,
              },
            }
          : {}),
      },
    },
  });
}

/**
 * Sends a message body this module did not build.
 *
 * The escape hatch for the two payloads that are shaped by pure code
 * elsewhere so they can be tested — order_details and order_status, whose
 * amounts must add up to the paisa and are therefore worth asserting on
 * without a network. `body` is everything but the recipient: type,
 * interactive, and a context when the message quotes another.
 *
 * Not a general-purpose hole. Anything sent often enough to have a shape
 * belongs in a named function above, where the caps and the caveats live.
 */
export function sendRawMessage(
  phoneNumberId: string,
  to: string,
  body: Record<string, unknown>,
  accessToken: string
): Promise<MetaSendMessageResponse> {
  return postToMessagesEndpoint(phoneNumberId, accessToken, { to, ...body });
}

/**
 * Which WhatsApp Business Accounts this token is actually allowed to manage.
 *
 * Meta's error 100 subcode 33 on a template create says only "cannot see
 * that item", and the three causes — wrong account id, an account the
 * System User was never given, a token from a different business — look
 * identical from the outside. The panel was printing all three and
 * leaving the client to work out which, which for somebody who has never
 * opened Business Settings is not a fixable instruction.
 *
 * debug_token answers it directly. A business integration token carries
 * granular_scopes, and the target_ids under whatsapp_business_management
 * are the accounts it may create templates on. Comparing that list with
 * the id we stored turns "something is wrong with Meta" into either a
 * one-line instruction or, when there is exactly one other answer, a
 * correction the app can make by itself.
 *
 * Returns null when the question could not be asked — an older token
 * shape, or a Graph version that refuses debug_token to this caller.
 * Null means "no opinion", never "no accounts".
 */
export async function manageableWabaIds(accessToken: string): Promise<string[] | null> {
  try {
    assertUsableAccessToken(accessToken);

    const url = `${META_GRAPH_BASE_URL}/debug_token?input_token=${encodeURIComponent(
      accessToken
    )}&access_token=${encodeURIComponent(accessToken)}`;

    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) return null;

    const body = (await response.json()) as {
      data?: {
        granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
      };
    };

    const scopes = body.data?.granular_scopes;
    if (!Array.isArray(scopes)) return null;

    const management = scopes.find(
      (entry) => entry.scope === "whatsapp_business_management"
    );
    // The scope present with no target_ids means every account the user
    // has, which is not a list we can compare against — no opinion.
    if (!management) return [];
    if (!Array.isArray(management.target_ids)) return null;

    return management.target_ids.filter((id): id is string => typeof id === "string");
  } catch {
    return null;
  }
}

/**
 * Whether this is Meta's "cannot see that item" refusal.
 *
 * Error 100 with subcode 33. Distinguished from every other 100 — of
 * which there are many, most of them genuine problems with the payload
 * — because this one and only this one is worth re-checking which
 * account the token can reach.
 */
export function isUnseenObject(error: MetaApiError): boolean {
  const detail = (error.body as { error?: { code?: unknown; error_subcode?: unknown } })?.error;
  return Number(detail?.code) === 100 && Number(detail?.error_subcode) === 33;
}
