"use server";

import { createHash, randomBytes } from "node:crypto";
import { normaliseFieldName } from "@/lib/assistant-actions";
import { isMissingColumn, plainWriteError } from "@/lib/data-error";
import { revalidatePath } from "next/cache";
import { availableStarters } from "@/lib/faq-starters";
import { checkScheduled, plainMessageReach } from "@/lib/scheduled-message";
import {
  assistantClaimedMessage,
  assistantHoldingNumber,
  chatbotHoldingNumber,
  claimedMessage,
} from "@/lib/number-claims";
import { conflicts } from "@/lib/number-conflicts";
import { callProvider } from "@/lib/ai-call";
import { pastedKeyVerdict } from "@/lib/ai-failure";
import { fetchedKind, knowledgeSource } from "@/lib/knowledge-import";
import { documentText } from "@/lib/document-text";
import { DRIVE_API, driveContentUrl, driveFileRole } from "@/lib/google-drive";
import {
  AUDIENCE_MODES,
  audienceProblem,
  describeAudience,
  parseNumberList,
  readReplyAudience,
  type AudienceMode,
} from "@/lib/reply-audience";
import {
  MAX_FILES,
  MAX_SETS,
  driveFileId,
  fileProblem,
  readMediaLibrary,
  type MediaFile,
} from "@/lib/assistant-media";
import { variableCount } from "@/lib/template-variables";
import { fillVariables } from "@/lib/template-spec";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { firstChatbotEmail } from "@/lib/email-templates";
import { ownerEmail } from "@/lib/billing-emails";
import { requireOrg } from "@/lib/org";
import { NODE_DEFS, type FlowEdge, type FlowNode } from "@/types/flow";
import { encryptToken } from "@/lib/crypto";
import { checkAccessToken } from "@/lib/access-token";
import {
  defaultModelFor,
  isProviderId,
  presetById,
  providerById,
} from "@/lib/ai-providers";
import { isLanguage, isTone } from "@/lib/agent-setup";
import { parseClock } from "@/lib/working-hours";
import {
  KNOWLEDGE_SOURCE_TYPES,
  type AiAssistant,
  type KnowledgeSourceType,
} from "@/types/portal";
import { integrationBySlug } from "@/lib/integrations";
import { CRM_LABEL, isCrmProvider } from "@/lib/crm";
import {
  BULK_SYNC_LIMIT,
  loadCrmConnections,
  syncAllContacts,
  testCrmConnection,
} from "@/lib/crm-sync";
import { generateFlow, PLATFORM_FLOW_MODEL } from "@/lib/flow-generator";
import { buildInstructions, PROMPT_BUILDER_MODEL } from "@/lib/prompt-builder";
import type { ActionResult } from "./actions";

// As in actions.ts: the org is always re-derived from the session, never
// taken from the submitted form.

async function requireManager() {
  const ctx = await requireOrg();
  if (ctx.role !== "owner" && ctx.role !== "admin") return null;
  return ctx;
}

// ---------------------------------------------------------------- AI assistants

/**
 * Creates the row and hands back its id, so the caller can send the user
 * straight into the editor. Everything else about an assistant is edited
 * there rather than guessed at creation time.
 */
export async function createAiAssistant(
  formData: FormData
): Promise<ActionResult & { id?: string }> {
  const { orgId } = await requireOrg();

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Assistant name is required." };

  const presetId = String(formData.get("prompt_preset") ?? "support");
  const preset = presetById(presetId);
  const providerId = String(formData.get("provider") ?? "anthropic");
  const provider = isProviderId(providerId) ? providerId : "anthropic";

  const supabase = await createClient();
  // What the role switches on that is newer than some databases. Sent
  // separately so an agent can still be created before the update is run.
  const roleExtras = {
    ...(preset?.humanStyle !== undefined ? { human_style: preset.humanStyle } : {}),
    ...(preset?.reactions !== undefined ? { react_with_emoji: preset.reactions } : {}),
    // A role that shows stock shows it from the start.
    ...(preset?.id === "showroom" ? { can_send_photos: true } : {}),
  };
  const row = {
      org_id: orgId,
      name,
      role: preset?.role ?? "Support agent",
      provider,
      model: defaultModelFor(provider),
      system_prompt: preset?.prompt ?? "",
      prompt_preset: preset?.id ?? "custom",
      // The settings that come with the role. Only the ones a role sets,
      // so creating any other kind of agent writes exactly what it did.
      ...(preset?.language ? { primary_language: preset.language } : {}),
      ...(preset?.tone ? { tone: preset.tone } : {}),
      // New assistants start switched off. An assistant that begins
      // answering customers the moment it is named, before anyone has read
      // its prompt, is a support incident waiting to happen.
      is_active: false,
  };

  let { data, error } = await supabase
    .from("ai_assistants")
    .insert({ ...row, ...roleExtras })
    .select("id")
    .single();
  if (error && isMissingColumn(error) && Object.keys(roleExtras).length > 0) {
    ({ data, error } = await supabase.from("ai_assistants").insert(row).select("id").single());
  }

  if (error || !data) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/ai-assistant");
  return { ok: true, message: "Assistant created.", id: data.id };
}

/** The assistant an org's AI features should run on: their own key first. */
async function orgAiConfig(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string
) {
  const { data } = await supabase
    .from("ai_assistants")
    .select("provider, model, api_key_encrypted, api_base_url")
    .eq("org_id", orgId)
    .not("api_key_encrypted", "is", null)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return data;
}

/** Writes the system prompt from a plain-language description of the job. */
export async function generateAssistantInstructions(
  description: string,
  role: string
): Promise<ActionResult & { prompt?: string }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const own = await orgAiConfig(supabase, orgId);

  const result = await buildInstructions(
    description,
    role,
    // Both branches carry the workspace, so the key saved on the
    // Integrations page is reachable. The fallback branch especially:
    // it is taken when no assistant has a key of its own, which is
    // exactly when the workspace key is the only one there is.
    own
      ? {
          ...own,
          // Their assistant is tuned for chat replies; a prompt needs
          // structure and a little more room.
          temperature: PROMPT_BUILDER_MODEL.temperature,
          max_tokens: PROMPT_BUILDER_MODEL.max_tokens,
          org_id: orgId,
        }
      : { ...PROMPT_BUILDER_MODEL, org_id: orgId }
  );

  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, prompt: result.prompt, message: "Instructions written." };
}

/**
 * Pulls the readable text off a page so it can be stored as knowledge.
 *
 * The assistant answers from what is stored here — it never browses — so the
 * text is fetched once, now, and kept.
 */
export async function importKnowledgeFromUrl(
  url: string
): Promise<ActionResult & { title?: string; content?: string }> {
  await requireOrg();

  const source = knowledgeSource(url);
  if (!source) {
    return { ok: false, error: "That is not a web link. It should start with https://" };
  }

  let response: Response;
  try {
    response = await fetch(source.url, {
      headers: { accept: "text/html,text/plain,text/csv,*/*;q=0.5" },
      signal: AbortSignal.timeout(15_000),
      redirect: "follow",
    });
  } catch {
    return { ok: false, error: "Could not reach that page. Check the link and try again." };
  }

  const NOT_SHARED =
    "Google would not share that file. In Google, tap Share and set General access to “Anyone with the link”, then paste the link again.";
  if (!response.ok) {
    return {
      ok: false,
      error: source.kind === "page" ? `That page returned ${response.status}. Check the link.` : NOT_SHARED,
    };
  }

  const kind = fetchedKind(response.headers.get("content-type") ?? "text/html");
  if (kind === "media") {
    return {
      ok: false,
      error: "That link is a photo or video. Add it in “Photos & videos” further down this page — the assistant sends those in the chat.",
    };
  }
  const fileName =
    /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  const label = fileName ? decodeURIComponent(fileName) : "That file";

  if (kind === "pdf" || kind === "other") {
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > 20 * 1024 * 1024) {
      return { ok: false, error: `${label} is over 20 MB. Split it, or paste the important parts in.` };
    }
    const read = await documentText(
      new Uint8Array(await response.arrayBuffer()),
      response.headers.get("content-type") ?? "",
      label
    );
    if (!read.ok) return { ok: false, error: read.error };
    return {
      ok: true,
      title: fileName ? decodeURIComponent(fileName).replace(/\.[^.]+$/, "").slice(0, 120) : new URL(source.url).hostname,
      content: read.text,
    };
  }
  // A Google export that comes back as a web page is the sign-in screen:
  // the file is private.
  if (source.kind !== "page" && kind === "html") {
    return { ok: false, error: NOT_SHARED };
  }

  const raw = (await response.text()).slice(0, 500_000);

  if (kind === "text") {
    const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 40_000);
    if (text.length < 10) return { ok: false, error: "That file is empty." };
    const title = fileName
      ? decodeURIComponent(fileName).replace(/\.[^.]+$/, "").slice(0, 120)
      : source.kind === "google-doc"
        ? source.label
        : new URL(source.url).hostname;
    return { ok: true, title, content: text };
  }

  const html = raw;

  // script and style first, or their contents land in the knowledge base as
  // a wall of minified JavaScript.
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 40_000);

  if (text.length < 40) {
    return {
      ok: false,
      error: "There was no readable text on that page — it may render entirely in JavaScript. Copy the text in by hand instead.",
    };
  }

  const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
  const title = (titleMatch?.[1] ?? new URL(source.url).hostname).trim().slice(0, 120);

  return { ok: true, title, content: text };
}

/**
 * The whole Settings tab: who the assistant is, its prompt, and the provider
 * and key it runs on. One action because they are one decision — saving the
 * model apart from the key leaves an assistant pointing at something it
 * cannot authenticate against.
 */
export async function saveAssistantSettings(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");

  const providerId = String(formData.get("provider") ?? "anthropic");
  if (!isProviderId(providerId)) return { ok: false, error: "Unknown provider." };
  const provider = providerById(providerId)!;

  const model = String(formData.get("model") ?? "").trim() || defaultModelFor(providerId);
  if (!model) return { ok: false, error: "Pick a model, or type one for your endpoint." };

  const temperature = Number(formData.get("temperature") ?? 0.7);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    return { ok: false, error: "Creativity must be between 0 and 2." };
  }

  const maxTokens = Number(formData.get("max_tokens") ?? 1024);
  if (!Number.isFinite(maxTokens) || maxTokens < 64 || maxTokens > 8192) {
    return { ok: false, error: "Reply length must be between 64 and 8192 tokens." };
  }

  const baseUrl = String(formData.get("api_base_url") ?? "").trim();
  if (provider.needsBaseUrl && !baseUrl) {
    return {
      ok: false,
      error: "A custom endpoint needs a base URL, e.g. https://openrouter.ai/api/v1",
    };
  }
  if (baseUrl && !/^https:\/\/|^http:\/\/localhost/.test(baseUrl)) {
    return { ok: false, error: "The base URL must start with https:// (or http://localhost)." };
  }

  // Only what this step shows. It used to write the name, the role, the
  // prompt and the handoff keywords too — which was correct while one form
  // owned every field, and became a way to silently undo the Persona step
  // the moment a second form owned some of them.
  const update: Partial<AiAssistant> = {
    provider: providerId,
    model,
    api_base_url: provider.needsBaseUrl ? baseUrl : null,
    temperature,
    max_tokens: Math.round(maxTokens),
    updated_at: new Date().toISOString(),
  };

  // Three cases: clear it, replace it, or leave the stored one alone. An
  // empty box means "no change" — otherwise every unrelated save on this
  // tab would wipe a key the tenant pasted once and cannot read back.
  if (String(formData.get("remove_api_key") ?? "") === "true") {
    update.api_key_encrypted = null;
  } else {
    const pasted = String(formData.get("api_key") ?? "");
    if (pasted.trim()) {
      const check = checkAccessToken(pasted);
      if (!check.ok || !check.token) {
        return { ok: false, error: check.error ?? "That API key cannot be used." };
      }
      update.api_key_encrypted = encryptToken(check.token);
    }
  }

  // A newly pasted key is tried once before it is kept: a refused key
  // otherwise saves without complaint and fails on the next customer.
  let keyNote: string | null = null;
  if (update.api_key_encrypted) {
    const test = await callProvider(
      {
        provider: providerId,
        model,
        api_key_encrypted: update.api_key_encrypted,
        api_base_url: update.api_base_url ?? null,
        temperature,
        max_tokens: 64,
        org_id: orgId,
      },
      "Reply with the single word OK.",
      [{ role: "user", text: "Hi" }],
      { timeoutMs: 15_000 }
    );
    const verdict = pastedKeyVerdict(test.ok ? null : test.error, provider.name);
    if (!verdict.save) return { ok: false, error: verdict.message ?? "That key cannot be used." };
    keyNote = verdict.message;
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_assistants")
    .update(update)
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath(`/ai-assistant/${id}`);
  revalidatePath("/ai-assistant");
  return { ok: true, message: keyNote ?? "Assistant saved." };
}

/**
 * Who a chatbot or an assistant answers: everyone, everyone except a
 * list, or only a list. Saved on its own, so it never disturbs the rest
 * of either editor's settings.
 */
export async function saveReplyAudience(
  kind: "assistant" | "chatbot",
  id: string,
  input: { mode: string; numbers: string; tags: string[]; everywhere?: boolean }
): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const mode: AudienceMode = AUDIENCE_MODES.includes(input.mode as AudienceMode)
    ? (input.mode as AudienceMode)
    : "everyone";
  const audience = readReplyAudience({
    mode,
    numbers: parseNumberList(input.numbers ?? ""),
    tags: Array.isArray(input.tags) ? input.tags : [],
  });
  const problem = audienceProblem(audience);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const change = { reply_audience: audience, updated_at: new Date().toISOString() };

  // The same list on every chatbot and assistant in the workspace — what
  // somebody means by "stop replying to my friends", who should not have
  // to find each bot that might answer them.
  if (input.everywhere) {
    const [assistants, chatbots] = await Promise.all([
      supabase.from("ai_assistants").update(change).eq("org_id", orgId).select("id"),
      supabase.from("chatbot_flows").update(change).eq("org_id", orgId).select("id"),
    ]);
    const failed = assistants.error ?? chatbots.error;
    if (failed) {
      if (isMissingColumn(failed)) {
        return { ok: false, error: "This starts working once the latest database update is run." };
      }
      return { ok: false, error: plainWriteError(failed) };
    }
    revalidatePath("/chatbot", "layout");
    revalidatePath("/ai-assistant", "layout");
    const bots = (assistants.data?.length ?? 0) + (chatbots.data?.length ?? 0);
    return {
      ok: true,
      message: `Saved on all ${bots} chatbots and assistants. ${describeAudience(audience)}.`,
    };
  }

  const { error } =
    kind === "assistant"
      ? await supabase.from("ai_assistants").update(change).eq("id", id).eq("org_id", orgId)
      : await supabase.from("chatbot_flows").update(change).eq("id", id).eq("org_id", orgId);

  if (error) {
    if (isMissingColumn(error)) {
      return { ok: false, error: "This starts working once the latest database update is run." };
    }
    return { ok: false, error: plainWriteError(error) };
  }
  revalidatePath(kind === "assistant" ? `/ai-assistant/${id}` : `/chatbot/${id}`);
  if (kind === "chatbot") revalidatePath("/chatbot");
  return { ok: true, message: `Saved. ${describeAudience(audience)}.` };
}

/**
 * The assistant's own photos and videos. The whole library is saved at
 * once, as the screen holds it, and read back through the same function
 * the assistant uses — so what is stored is exactly what can be sent.
 */
export async function saveAssistantMedia(id: string, library: unknown): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const incoming = Array.isArray(library) ? library : [];
  if (incoming.length > MAX_SETS) {
    return { ok: false, error: `Up to ${MAX_SETS} sets per assistant.` };
  }
  for (const entry of incoming) {
    const row = (entry ?? {}) as { title?: unknown; files?: unknown };
    const files = Array.isArray(row.files) ? row.files : [];
    const title = typeof row.title === "string" ? row.title.trim() : "";
    if (files.length > 0 && !title) return { ok: false, error: "Every set needs a name." };
    if (title && files.length === 0) return { ok: false, error: `“${title}” has no photos or videos yet.` };
    if (files.length > MAX_FILES) return { ok: false, error: `“${title}” has more than ${MAX_FILES} files.` };
  }
  const sets = readMediaLibrary(incoming);

  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_assistants")
    .update({ media_library: sets, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) {
    if (isMissingColumn(error)) {
      return {
        ok: false,
        error: "Photos and videos start working once the latest database update is run.",
      };
    }
    return { ok: false, error: plainWriteError(error) };
  }
  revalidatePath(`/ai-assistant/${id}`);
  return {
    ok: true,
    message:
      sets.length === 0
        ? "Saved. The assistant has no photos or videos to send."
        : `Saved. The assistant can now send ${sets.length === 1 ? "this set" : `these ${sets.length} sets`}.`,
  };
}

/**
 * Copies a file from a Google Drive share link into this workspace's
 * media, so WhatsApp gets a direct link it can fetch. A Drive page link is
 * a web page, not the file, and WhatsApp cannot send it.
 *
 * Only Drive: the download address is built here from the file id, never
 * taken from what was pasted, so this cannot be pointed at anything else.
 */
export async function importDriveMedia(
  link: string
): Promise<ActionResult & { file?: MediaFile }> {
  const { orgId } = await requireOrg();
  const id = driveFileId(link);
  if (!id) {
    return { ok: false, error: "That is not a Google Drive file link. Open the file in Drive, tap Share → Copy link, and paste that." };
  }

  let response: Response;
  try {
    response = await fetch(`https://drive.google.com/uc?export=download&id=${id}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, error: "Could not reach Google Drive. Try again in a minute." };
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  const NOT_SHARED =
    "Google Drive did not hand over the file. In Drive, tap Share and set General access to “Anyone with the link”, then paste the link again.";
  if (!response.ok || contentType.startsWith("text/html")) {
    return { ok: false, error: NOT_SHARED };
  }

  const declared = Number(response.headers.get("content-length") ?? 0);
  const name =
    /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
    "Drive file";
  if (declared) {
    const early = fileProblem(name, contentType, declared);
    if (early) return { ok: false, error: early };
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const problem = fileProblem(decodeURIComponent(name), contentType, bytes.byteLength);
  if (problem) return { ok: false, error: problem };

  const kind = contentType.startsWith("video/") ? "video" : "image";
  const extension = contentType.includes("png")
    ? "png"
    : contentType.includes("3gpp")
      ? "3gp"
      : kind === "video"
        ? "mp4"
        : "jpg";
  const path = `${orgId}/assistant-media/${crypto.randomUUID()}.${extension}`;

  const supabase = await createClient();
  const { error } = await supabase.storage
    .from("media")
    .upload(path, bytes, { contentType: contentType.split(";")[0], upsert: false });
  if (error) return { ok: false, error: "Could not save that file. Try again, or upload it from your gallery." };

  const url = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
  return { ok: true, file: { url, kind } };
}

/**
 * The text of a document picked in Google Drive, for a knowledge entry.
 *
 * The browser holds the Google sign-in; it passes the short-lived access
 * token for this one read. The token only opens files the business picked
 * (drive.file), the address is built here from the file id, and the token
 * is used once and not kept.
 */
export async function readDriveDocument(file: {
  id: string;
  name: string;
  mimeType: string;
  accessToken: string;
}): Promise<ActionResult & { title?: string; content?: string }> {
  await requireOrg();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(file.id) || !file.accessToken) {
    return { ok: false, error: "That file could not be opened. Pick it again." };
  }
  if (driveFileRole(file.mimeType) !== "document") {
    return { ok: false, error: `${file.name} is not a document.` };
  }

  const url = driveContentUrl({ id: file.id, mimeType: file.mimeType });
  if (!url.startsWith(`${DRIVE_API}/`)) return { ok: false, error: "That file could not be opened." };

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${file.accessToken}` },
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: `Google Drive did not answer for ${file.name}. Try again.` };
  }
  if (response.status === 401) {
    return { ok: false, error: "The Google sign-in ran out. Press Google Drive again." };
  }
  if (!response.ok) {
    return { ok: false, error: `Google Drive would not open ${file.name}.` };
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > 20 * 1024 * 1024) {
    return { ok: false, error: `${file.name} is over 20 MB. Split it, or paste the important parts in.` };
  }

  const read = await documentText(
    new Uint8Array(await response.arrayBuffer()),
    response.headers.get("content-type") ?? file.mimeType,
    file.name
  );
  if (!read.ok) return { ok: false, error: read.error };
  return { ok: true, title: file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "").slice(0, 120), content: read.text };
}

/**
 * The text of a PDF or Word file uploaded from the computer. The browser
 * puts the file in this workspace's storage first — server actions take
 * only a few MB, and a price-list PDF is often more — then this reads it
 * and deletes it: the text is what is kept.
 */
export async function readStoredDocument(
  path: string,
  name: string
): Promise<ActionResult & { title?: string; content?: string }> {
  const { orgId } = await requireOrg();
  if (!path.startsWith(`${orgId}/knowledge-uploads/`) || path.includes("..")) {
    return { ok: false, error: "That upload could not be found. Try again." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from("media").download(path);
  if (error || !data) return { ok: false, error: "That upload could not be found. Try again." };

  const read = await documentText(new Uint8Array(await data.arrayBuffer()), data.type, name);
  await supabase.storage.from("media").remove([path]);
  if (!read.ok) return { ok: false, error: read.error };
  return { ok: true, title: name.replace(/\.[A-Za-z0-9]{1,5}$/, "").slice(0, 120), content: read.text };
}

/** The Agent Rules tab: memory, working hours and follow-up. */
export async function saveAssistantRules(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");

  const memoryTurns = Number(formData.get("memory_turns") ?? 20);
  if (!Number.isFinite(memoryTurns) || memoryTurns < 0 || memoryTurns > 100) {
    return { ok: false, error: "Memory must be between 0 and 100 messages." };
  }

  const delay = Number(formData.get("followup_delay_minutes") ?? 60);
  const maxFollowups = Number(formData.get("max_followups") ?? 1);
  const followupEnabled = String(formData.get("followup_enabled") ?? "") === "true";
  if (followupEnabled) {
    if (!Number.isFinite(delay) || delay < 1 || delay > 10080) {
      return { ok: false, error: "The follow-up delay must be between 1 minute and 7 days." };
    }
    if (!Number.isFinite(maxFollowups) || maxFollowups < 0 || maxFollowups > 10) {
      return { ok: false, error: "Send between 0 and 10 follow-ups." };
    }
    if (!String(formData.get("followup_message") ?? "").trim()) {
      return { ok: false, error: "Write the follow-up message, or turn follow-ups off." };
    }
  }

  const supabase = await createClient();
  const photos = { can_send_photos: String(formData.get("can_send_photos") ?? "") === "true" };
  const rules = {
      memory_turns: Math.round(memoryTurns),
      use_knowledge_base: String(formData.get("use_knowledge_base") ?? "") === "true",
      // Which forms this assistant may open. Absent from the payload means
      // none were ticked, which is a real answer — the assistant loses the
      // forms it had, rather than keeping them because nothing was sent.
      form_ids: formData.getAll("form_ids").map((id) => String(id)).filter(Boolean),
      // What it may do, as opposed to what it may say.
      can_book: String(formData.get("can_book") ?? "") === "true",
      can_save_notes: String(formData.get("can_save_notes") ?? "") === "true",
      // One per line in the box, reduced to the spelling the runner
      // stores them under, so "Budget Range" and "budget_range" do not
      // become two columns.
      note_fields: String(formData.get("note_fields") ?? "")
        .split("\n")
        .map((line) => normaliseFieldName(line))
        .filter(Boolean)
        .slice(0, 20),
      followup_enabled: followupEnabled,
      followup_delay_minutes: Math.round(delay),
      followup_message: String(formData.get("followup_message") ?? "").trim(),
      max_followups: Math.round(maxFollowups),
      updated_at: new Date().toISOString(),
  };

  let { error } = await supabase
    .from("ai_assistants")
    .update({ ...rules, ...photos })
    .eq("id", id)
    .eq("org_id", orgId);

  // The photos switch is newer than the database may be; everything else
  // still saves.
  let photosWaiting = false;
  if (error && isMissingColumn(error)) {
    photosWaiting = true;
    ({ error } = await supabase.from("ai_assistants").update(rules).eq("id", id).eq("org_id", orgId));
  }

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath(`/ai-assistant/${id}`);
  return {
    ok: true,
    message: photosWaiting
      ? "Agent rules saved. Sending item photos starts working once the latest database update is run."
      : "Agent rules saved.",
  };
}

/**
 * Step one of the agent builder: who it is and how it speaks.
 *
 * A targeted update — only the columns this screen owns. Every other save
 * action in here fills a missing field with a default, which is correct
 * when one form owns every field and catastrophic when two do: the second
 * screen's save would quietly reset the first screen's work. So this one
 * names what it writes and touches nothing else.
 */
export async function saveAssistantPersona(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Give the agent a name." };

  const language = String(formData.get("primary_language") ?? "en");
  if (!isLanguage(language)) return { ok: false, error: "Pick a language from the list." };

  const tone = String(formData.get("tone") ?? "professional");
  if (!isTone(tone)) return { ok: false, error: "Pick a tone from the list." };

  const supabase = await createClient();
  const base = {
    name,
    role: String(formData.get("role") ?? "").trim() || "Support agent",
    system_prompt: String(formData.get("system_prompt") ?? "").trim(),
    prompt_preset: String(formData.get("prompt_preset") ?? "custom"),
    primary_language: language,
    multilingual_reply: String(formData.get("multilingual_reply") ?? "") === "true",
    tone,
    updated_at: new Date().toISOString(),
  };
  const style = {
    human_style: String(formData.get("human_style") ?? "") === "true",
    react_with_emoji: String(formData.get("react_with_emoji") ?? "") === "true",
  };

  let { error } = await supabase
    .from("ai_assistants")
    .update({ ...base, ...style })
    .eq("id", id)
    .eq("org_id", orgId);

  // The WhatsApp style switches are newer than the database may be. The
  // rest of the persona still saves; the switches wait for the update.
  let styleWaiting = false;
  if (error && isMissingColumn(error)) {
    styleWaiting = true;
    ({ error } = await supabase.from("ai_assistants").update(base).eq("id", id).eq("org_id", orgId));
  }

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath(`/ai-assistant/${id}`);
  return {
    ok: true,
    message: styleWaiting
      ? "Persona saved. The WhatsApp style switches start working once the latest database update is run."
      : "Persona saved.",
  };
}

/**
 * Step four: when the agent stands down.
 *
 * The handoff keywords and the working hours, which used to live three
 * screens apart and are the same decision asked twice. A targeted update,
 * like the persona one: it names what it writes, so a save here cannot
 * reset what another step owns.
 */
export async function saveAssistantSafety(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");

  const start = String(formData.get("working_hours_start") ?? "09:00");
  const end = String(formData.get("working_hours_end") ?? "18:00");
  const enabled = String(formData.get("working_hours_enabled") ?? "") === "true";

  if (enabled) {
    if (parseClock(start) === null || parseClock(end) === null) {
      return { ok: false, error: "Working hours must be times like 09:00 and 18:00." };
    }
    if (start === end) {
      return { ok: false, error: "The opening and closing time cannot be the same." };
    }
  }

  const workingDays = formData
    .getAll("working_days")
    .map((day) => Number(day))
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (enabled && workingDays.length === 0) {
    return { ok: false, error: "Pick at least one working day, or turn working hours off." };
  }

  const handoffKeywords = String(formData.get("handoff_keywords") ?? "")
    .split(",")
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);

  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_assistants")
    .update({
      handoff_keywords: handoffKeywords,
      stop_on_human: String(formData.get("stop_on_human") ?? "") === "true",
      working_hours_enabled: enabled,
      working_hours_timezone: String(formData.get("working_hours_timezone") ?? "UTC"),
      working_hours_start: start,
      working_hours_end: end,
      working_days: workingDays,
      off_hours_message: String(formData.get("off_hours_message") ?? "").trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath(`/ai-assistant/${id}`);
  return { ok: true, message: "Safety rules saved." };
}

export async function toggleAiAssistant(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");
  const isActive = String(formData.get("is_active") ?? "") === "true";

  const supabase = await createClient();

  // Going live, not pausing: one live assistant per number. Checked on the
  // switch as well as on the number picker, because the natural order is
  // to pick the number while it is paused and switch it on afterwards.
  if (!isActive) {
    const { data: own } = await supabase
      .from("ai_assistants")
      .select("connection_id")
      .eq("id", id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!own) return { ok: false, error: "That assistant no longer exists in this workspace." };

    const holder = await assistantHoldingNumber(supabase, orgId, own.connection_id, id);
    if (holder) {
      return { ok: false, error: assistantClaimedMessage(holder.name, !own.connection_id) };
    }
  }

  const { error } = await supabase
    .from("ai_assistants")
    .update({ is_active: !isActive, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/ai-assistant");
  revalidatePath(`/ai-assistant/${id}`);
  return { ok: true, message: isActive ? "Assistant paused." : "Assistant is live." };
}

/**
 * Pauses every live assistant that can never reply — the ones sharing a
 * number with another live one that always wins. Nothing a customer sees
 * changes: these were not answering anyone.
 *
 * Worked out here from the database, not from the ids a screen sends, so
 * a stale page cannot pause the one that is actually answering.
 */
export async function pauseUnreachedAssistants(): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ai_assistants")
    .select("id, name, connection_id, created_at, is_active")
    .eq("org_id", orgId)
    .eq("is_active", true);
  if (error) return { ok: false, error: plainWriteError(error) };

  const unreached = conflicts(
    (data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      connectionId: row.connection_id,
      createdAt: row.created_at,
      isActive: row.is_active,
    }))
  ).flatMap((conflict) => conflict.shadowed.map((row) => row.id));

  if (unreached.length === 0) return { ok: true, message: "Every live assistant already has its own number." };

  const { error: pauseError } = await supabase
    .from("ai_assistants")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .in("id", unreached)
    .eq("org_id", orgId);
  if (pauseError) return { ok: false, error: plainWriteError(pauseError) };

  revalidatePath("/ai-assistant");
  return {
    ok: true,
    message: `Paused ${unreached.length} assistant${unreached.length === 1 ? "" : "s"} that never replied.`,
  };
}

export async function deleteAiAssistant(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_assistants")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/ai-assistant");
  return { ok: true, message: "Assistant deleted." };
}

// ------------------------------------------------------- Knowledge base

export async function saveKnowledgeEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const assistantId = String(formData.get("assistant_id") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const content = String(formData.get("content") ?? "").trim();
  const sourceUrl = String(formData.get("source_url") ?? "").trim();
  const sourceType = String(formData.get("source_type") ?? "text");

  if (!title) return { ok: false, error: "Give this entry a title." };
  if (!KNOWLEDGE_SOURCE_TYPES.includes(sourceType as KnowledgeSourceType)) {
    return { ok: false, error: "Unknown knowledge source type." };
  }
  if (!content) {
    return {
      ok: false,
      error:
        sourceType === "url"
          ? "Paste the text from that page. The assistant reads what is stored here, it does not browse."
          : "This entry has no content for the assistant to read.",
    };
  }
  if (sourceUrl && !/^https?:\/\//.test(sourceUrl)) {
    return { ok: false, error: "The source link must start with http:// or https://" };
  }

  const supabase = await createClient();
  const existingId = String(formData.get("id") ?? "").trim();

  const row = {
    title,
    content,
    source_type: sourceType as KnowledgeSourceType,
    source_url: sourceUrl || null,
    // Scoped to one assistant when opened from its editor, org-wide when
    // added from the shared list.
    assistant_id: assistantId || null,
    updated_at: new Date().toISOString(),
  };

  const { error } = existingId
    ? await supabase
        .from("assistant_knowledge")
        .update(row)
        .eq("id", existingId)
        .eq("org_id", orgId)
    : await supabase.from("assistant_knowledge").insert({ org_id: orgId, ...row });

  if (error) return { ok: false, error: plainWriteError(error) };
  if (assistantId) revalidatePath(`/ai-assistant/${assistantId}`);
  revalidatePath("/ai-assistant");
  return { ok: true, message: existingId ? "Entry updated." : "Added to the knowledge base." };
}

export async function toggleKnowledgeEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const isActive = String(formData.get("is_active") ?? "") === "true";

  const supabase = await createClient();
  const { error } = await supabase
    .from("assistant_knowledge")
    .update({ is_active: !isActive, updated_at: new Date().toISOString() })
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath(`/ai-assistant/${String(formData.get("assistant_id") ?? "")}`);
  return { ok: true };
}

export async function deleteKnowledgeEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const supabase = await createClient();
  const { error } = await supabase
    .from("assistant_knowledge")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath(`/ai-assistant/${String(formData.get("assistant_id") ?? "")}`);
  return { ok: true, message: "Entry removed." };
}

// ---------------------------------------------------------------- Chatbot

export async function saveChatbotFlow(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const name = String(formData.get("name") ?? "").trim();
  const triggerType = String(formData.get("trigger_type") ?? "keyword");
  const triggerValue = String(formData.get("trigger_value") ?? "").trim() || null;
  const reply = String(formData.get("reply") ?? "").trim();
  const buttonsRaw = String(formData.get("buttons") ?? "").trim();

  if (!name) return { ok: false, error: "Bot name is required." };
  if (triggerType === "keyword" && !triggerValue) {
    return { ok: false, error: "A keyword is required for keyword triggers." };
  }

  // The quick form produces a real two-node graph rather than its own
  // shape, so opening it in the builder afterwards needs no conversion:
  // a trigger wired to one reply.
  const buttons = buttonsRaw
    ? buttonsRaw
        .split(",")
        .map((b) => b.trim())
        .filter(Boolean)
        .slice(0, 3)
        .map((title, index) => ({ id: `btn_${index}`, title }))
    : [];

  const stamp = Date.now().toString(36);
  const triggerId = `on_message_${stamp}`;
  const replyId = `send_${stamp}`;

  const nodes: FlowNode[] = [
    {
      id: triggerId,
      kind: "on_message",
      position: { x: 120, y: 180 },
      data: {
        keywords: triggerValue ? [triggerValue] : [],
        fuzzy: false,
        sensitivity: 80,
      },
    },
    {
      id: replyId,
      kind: buttons.length ? "send_buttons" : "send_text",
      position: { x: 470, y: 180 },
      data: buttons.length
        ? { body: reply || "Hi! How can we help?", footer: "", buttons }
        : { body: reply || "Hi! How can we help?" },
    },
  ];

  const edges: FlowEdge[] = [
    { id: `e_${stamp}`, source: triggerId, target: replyId, sourceHandle: null },
  ];

  const supabase = await createClient();
  const { error } = await supabase.from("chatbot_flows").insert({
    org_id: orgId,
    name,
    trigger_type: triggerType as "keyword" | "welcome" | "fallback" | "menu" | "business_hours",
    trigger_value: triggerValue,
    nodes,
    edges,
    entry_node_id: triggerId,
    is_active: false,
  });

  if (error) {
    // The partial unique index on active triggers surfaces here.
    if (error.code === "23505") {
      return { ok: false, error: "Another active bot already uses that trigger." };
    }
    return { ok: false, error: plainWriteError(error) };
  }

  // The first bot in this workspace is worth a word. Deduped on the
  // workspace, so the second and the fiftieth are silent — a
  // congratulations that arrives every time somebody adds a bot stops
  // being a congratulations.
  await congratulateFirstBot(supabase, orgId, name);

  revalidatePath("/chatbot");
  return { ok: true, message: "Bot created. Activate it when you're ready." };
}

export async function toggleChatbotFlow(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const isActive = String(formData.get("is_active") ?? "") === "true";
  const id = String(formData.get("id") ?? "");

  const supabase = await createClient();

  // Switching one on, not off. A number claimed by another active bot
  // cannot be taken by this one — otherwise the rule is avoidable by
  // pinning the number while the bot is off and then switching it on,
  // which is the order somebody building a bot naturally works in.
  if (!isActive) {
    const { data: bot } = await supabase
      .from("chatbot_flows")
      .select("connection_id")
      .eq("id", id)
      .eq("org_id", orgId)
      .maybeSingle();

    if (bot?.connection_id) {
      const holder = await chatbotHoldingNumber(supabase, orgId, bot.connection_id, id);
      if (holder) return { ok: false, error: claimedMessage(holder.name) };
    }
  }

  const { error } = await supabase
    .from("chatbot_flows")
    .update({ is_active: !isActive })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "Another active bot already uses that trigger." };
    }
    return { ok: false, error: plainWriteError(error) };
  }

  revalidatePath("/chatbot");
  return { ok: true };
}

export async function deleteChatbotFlow(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("chatbot_flows")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/chatbot");
  return { ok: true, message: "Bot deleted." };
}

// ---------------------------------------------------------------- FAQ

/**
 * Writes an FAQ — a new one, or an edit to one that exists.
 *
 * It only ever inserted. An answer with a typo in it, or a price that
 * changed, could be deleted and retyped and nothing else, which for the
 * screen people are most likely to maintain weekly is the wrong way
 * round: the keywords are the hard part and deleting threw them away.
 */
export async function saveFaqEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const id = String(formData.get("id") ?? "").trim();
  const question = String(formData.get("question") ?? "").trim();
  const answer = String(formData.get("answer") ?? "").trim();
  const keywords = String(formData.get("keywords") ?? "")
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  const category = String(formData.get("category") ?? "").trim() || null;
  // Empty means every number, which is what a one-number workspace wants.
  const connectionId = String(formData.get("connection_id") ?? "").trim() || null;

  if (!question || !answer) return { ok: false, error: "Question and answer are both required." };

  const supabase = await createClient();
  const fields = { question, answer, keywords, category, connection_id: connectionId };

  if (id) {
    // .select() on the update, because Postgres does not error on an
    // UPDATE whose rows RLS filtered out — it reports zero rows changed
    // and PostgREST returns that as success.
    const { data, error } = await supabase
      .from("faq_entries")
      .update(fields)
      .eq("id", id)
      .eq("org_id", orgId)
      .select("id");

    if (error) return { ok: false, error: plainWriteError(error) };
    if (!data || data.length === 0) {
      return { ok: false, error: "That question no longer exists in this workspace." };
    }

    revalidatePath("/faq-bot");
    return { ok: true, message: "Saved." };
  }

  const { error } = await supabase.from("faq_entries").insert({ org_id: orgId, ...fields });

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/faq-bot");
  return { ok: true, message: "FAQ added." };
}

/** Switches one answer on or off without losing its keywords. */
export async function toggleFaqEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const id = String(formData.get("id") ?? "").trim();
  const active = String(formData.get("is_active") ?? "") === "1";

  const { data, error } = await supabase
    .from("faq_entries")
    .update({ is_active: active })
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id");

  if (error) return { ok: false, error: plainWriteError(error) };
  if (!data || data.length === 0) {
    return { ok: false, error: "That question no longer exists in this workspace." };
  }

  revalidatePath("/faq-bot");
  return { ok: true, message: active ? "Answering again." : "Paused — it will not answer." };
}

export async function deleteFaqEntry(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("faq_entries")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/faq-bot");
  return { ok: true, message: "FAQ deleted." };
}

// ---------------------------------------------------------------- Reminders

export async function saveReminder(formData: FormData): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();

  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim() || null;
  const contactId = String(formData.get("contact_id") ?? "") || null;
  const remindAt = String(formData.get("remind_at") ?? "").trim();

  if (!title) return { ok: false, error: "Title is required." };
  if (!remindAt) return { ok: false, error: "Pick a date and time." };

  const when = new Date(remindAt);
  if (Number.isNaN(when.getTime())) return { ok: false, error: "That date could not be read." };

  const supabase = await createClient();
  const { error } = await supabase.from("reminders").insert({
    org_id: orgId,
    contact_id: contactId,
    created_by: user.id,
    title,
    body,
    remind_at: when.toISOString(),
  });

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/reminders");
  return { ok: true, message: "Reminder scheduled." };
}

export async function cancelReminder(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("reminders")
    .update({ status: "cancelled" })
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/reminders");
  return { ok: true, message: "Reminder cancelled." };
}

/**
 * Marks a reminder as shown, once somebody has actually seen it.
 *
 * "sent" is the existing terminal state and is what the Sent counter on
 * the page already reports, so a reminder that has been raised on screen
 * and acknowledged is the same thing as one that fired.
 *
 * Only a pending one is touched. A reminder cancelled in another tab
 * between the poll and the click must stay cancelled — the popup is the
 * stale view in that race, not the database.
 */
export async function acknowledgeReminder(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return { ok: false, error: "No reminder given." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("reminders")
    .update({ status: "sent" })
    .eq("id", id)
    .eq("org_id", orgId)
    .eq("status", "pending");

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/reminders");
  return { ok: true, message: "Reminder cleared." };
}

/**
 * Pushes a reminder out by a few minutes.
 *
 * The honest answer to a nudge arriving mid-task. Without it the only
 * choices are dismissing something not yet dealt with, or leaving a popup
 * on screen — and the first is how a follow-up gets lost.
 */
export async function snoozeReminder(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "").trim();
  const minutes = Number(formData.get("minutes") ?? 10);

  if (!id) return { ok: false, error: "No reminder given." };
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60 * 24 * 7) {
    return { ok: false, error: "Snooze for between a minute and a week." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("reminders")
    .update({ remind_at: new Date(Date.now() + minutes * 60_000).toISOString() })
    .eq("id", id)
    .eq("org_id", orgId)
    .eq("status", "pending");

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/reminders");
  return { ok: true, message: `Snoozed for ${minutes} minutes.` };
}

// ---------------------------------------------------------------- Integrations

export async function connectIntegration(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage integrations." };

  const slug = String(formData.get("provider") ?? "");
  const def = integrationBySlug(slug);
  if (!def) return { ok: false, error: "Unknown integration." };

  const credentials: Record<string, string> = {};
  const config: Record<string, string> = {};

  for (const field of def.fields) {
    const value = String(formData.get(field.name) ?? "").trim();
    if (field.required && !value) {
      return { ok: false, error: `${field.label} is required.` };
    }
    if (!value) continue;
    // Anything secret is encrypted; non-secret settings such as a shop
    // domain stay queryable in config.
    if (field.type === "password") credentials[field.name] = value;
    else config[field.name] = value;
  }

  let encrypted: string | null = null;
  if (Object.keys(credentials).length > 0) {
    try {
      encrypted = encryptToken(JSON.stringify(credentials));
    } catch (err) {
      return {
        ok: false,
        error: `Can't store credentials securely — ${
          err instanceof Error ? err.message : "encryption failed"
        } Add it in Vercel → Settings → Environment Variables, then redeploy.`,
      };
    }
  }

  const supabase = await createClient();
  const { error } = await supabase.from("org_integrations").upsert(
    {
      org_id: ctx.orgId,
      provider: slug,
      status: "connected",
      credentials_encrypted: encrypted,
      config,
      last_error: null,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "org_id,provider" }
  );

  if (error) return { ok: false, error: plainWriteError(error) };

  // A webhook-based provider is only genuinely connected once the delivery
  // target exists, so create it in the same step.
  //
  // Found by hand, not by a failure: this was an upsert on "id" with no id
  // in the payload, which Postgres resolves by generating a new one. So
  // reconnecting Zapier with a corrected URL left the old hook in place and
  // added a second — and the customer got every message twice, from a hook
  // they could not see they had two of. Find this provider's hook and
  // update it; insert only when there is none.
  if (def.capability === "via_webhook" && config.target_url) {
    const existing = await supabase
      .from("outgoing_webhooks")
      .select("id")
      .eq("org_id", ctx.orgId)
      .eq("name", def.name)
      .order("created_at")
      .limit(1);

    const hookId = existing.data?.[0]?.id;
    if (hookId) {
      await supabase
        .from("outgoing_webhooks")
        .update({
          target_url: config.target_url,
          is_active: true,
        })
        .eq("id", hookId)
        .eq("org_id", ctx.orgId);
    } else {
      await supabase.from("outgoing_webhooks").insert({
        org_id: ctx.orgId,
        name: def.name,
        target_url: config.target_url,
        events: ["message.received", "message.status", "contact.created"],
        secret: randomBytes(24).toString("base64url"),
        is_active: true,
      });
    }
  }

  revalidatePath("/integrations");
  return { ok: true, message: `${def.name} connected.` };
}

// ------------------------------------------------------------- CRM sync

/**
 * Tries the stored credentials against the CRM and says what came back.
 *
 * Connecting only encrypts what was typed; nothing checks it until the first
 * contact arrives, and by then the failure is a line in a log nobody is
 * watching. This is the check, on demand.
 */
export async function testCrm(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage integrations." };

  const provider = String(formData.get("provider") ?? "");
  if (!isCrmProvider(provider)) return { ok: false, error: "Not a CRM integration." };

  const supabase = await createClient();
  const [connection] = await loadCrmConnections(supabase, ctx.orgId, provider);
  if (!connection) {
    return {
      ok: false,
      error: `${CRM_LABEL[provider]} is not connected, or its stored credentials could not be decrypted. Disconnect and connect again.`,
    };
  }

  const failure = await testCrmConnection(connection);
  if (failure) {
    // Record it where the card can show it, so the state on screen matches
    // what the last attempt actually did.
    await supabase
      .from("org_integrations")
      .update({ last_error: failure, updated_at: new Date().toISOString() })
      .eq("org_id", ctx.orgId)
      .eq("provider", provider);
    revalidatePath("/integrations");
    return { ok: false, error: failure };
  }

  await supabase
    .from("org_integrations")
    .update({ last_error: null, updated_at: new Date().toISOString() })
    .eq("org_id", ctx.orgId)
    .eq("provider", provider);

  revalidatePath("/integrations");
  return { ok: true, message: `${CRM_LABEL[provider]} answered. The credentials work.` };
}

/**
 * Pushes existing contacts, for the ones that predate the connection.
 *
 * New contacts go across as they arrive; this is for the back catalogue.
 * Capped per run and it says so, because three HTTP calls per contact does
 * not fit in one request for a workspace with thousands of them.
 */
export async function syncCrmContacts(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage integrations." };

  const provider = String(formData.get("provider") ?? "");
  if (!isCrmProvider(provider)) return { ok: false, error: "Not a CRM integration." };

  const supabase = await createClient();
  const result = await syncAllContacts(supabase, ctx.orgId, provider);
  revalidatePath("/integrations");

  if (result.attempted === 0) {
    return {
      ok: false,
      error: result.firstError ?? "No contacts to sync yet.",
    };
  }

  const parts = [
    `${result.created} created`,
    `${result.updated} updated`,
    result.failed > 0 ? `${result.failed} failed` : null,
  ].filter(Boolean);

  if (result.failed > 0 && result.created + result.updated === 0) {
    return { ok: false, error: `Nothing reached ${CRM_LABEL[provider]} — ${result.firstError}` };
  }

  return {
    ok: true,
    message:
      `${CRM_LABEL[provider]}: ${parts.join(", ")}.` +
      (result.attempted >= BULK_SYNC_LIMIT
        ? ` Stopped at ${BULK_SYNC_LIMIT} contacts — run it again for the rest.`
        : "") +
      (result.firstError && result.failed > 0 ? ` First failure: ${result.firstError}` : ""),
  };
}

export async function disconnectIntegration(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage integrations." };

  const provider = String(formData.get("provider") ?? "");
  const supabase = await createClient();
  const { error } = await supabase
    .from("org_integrations")
    .delete()
    .eq("org_id", ctx.orgId)
    .eq("provider", provider);

  if (error) return { ok: false, error: plainWriteError(error) };

  // Disconnecting has to stop the deliveries, not only hide the card.
  // Connecting a webhook provider creates the hook that carries every
  // message out; deleting the row the card reads left that hook running, so
  // "Disconnected" was still posting customer messages to Slack or Zapier
  // afterwards. Deactivated rather than deleted: the delivery history stays
  // readable under Webhooks, and reconnecting reuses the same row.
  const def = integrationBySlug(provider);
  if (def?.capability === "via_webhook") {
    await supabase
      .from("outgoing_webhooks")
      .update({ is_active: false })
      .eq("org_id", ctx.orgId)
      .eq("name", def.name);
  }

  revalidatePath("/integrations");
  return { ok: true, message: "Disconnected." };
}

// ---------------------------------------------------------------- API keys

export async function createApiKey(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can create API keys." };

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Give the key a name so you can identify it later." };

  // Only the hash is stored. The plaintext is returned once, here, and can
  // never be recovered afterwards.
  const secret = randomBytes(24).toString("base64url");
  const key = `nc_live_${secret}`;
  const hash = createHash("sha256").update(key).digest("hex");

  const supabase = await createClient();
  const { error } = await supabase.from("api_keys").insert({
    org_id: ctx.orgId,
    name,
    key_prefix: key.slice(0, 12),
    key_hash: hash,
    created_by: ctx.user.id,
  });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/api-endpoints");
  return { ok: true, message: `Copy this now — it is shown only once:  ${key}` };
}

export async function revokeApiKey(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can revoke API keys." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", ctx.orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/api-endpoints");
  return { ok: true, message: "Key revoked." };
}

// ---------------------------------------------------------------- Webhooks

export async function createWebhook(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage webhooks." };

  const name = String(formData.get("name") ?? "").trim();
  const targetUrl = String(formData.get("target_url") ?? "").trim();

  if (!name) return { ok: false, error: "Name is required." };
  if (!/^https:\/\//i.test(targetUrl)) {
    return { ok: false, error: "The target URL must start with https://" };
  }

  const events = ["message.received", "message.status", "contact.created"].filter(
    (e) => formData.get(e) === "on"
  );

  const supabase = await createClient();
  const { error } = await supabase.from("outgoing_webhooks").insert({
    org_id: ctx.orgId,
    name,
    target_url: targetUrl,
    events: events.length ? events : ["message.received"],
    secret: randomBytes(24).toString("base64url"),
  });

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/integrations");
  return { ok: true, message: "Webhook created." };
}

export async function deleteWebhook(formData: FormData): Promise<ActionResult> {
  const ctx = await requireManager();
  if (!ctx) return { ok: false, error: "Only owners and admins can manage webhooks." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("outgoing_webhooks")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", ctx.orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/integrations");
  return { ok: true, message: "Webhook deleted." };
}

// ---------------------------------------------------------------- Commerce / Gallery

/**
 * Says well done for the first chatbot, and only the first.
 *
 * Counted rather than remembered: a workspace with exactly one bot has
 * just made it. Cheap because it is a head-count query, and only on the
 * create path.
 *
 * Never throws. A bot that saved and then failed because of an email
 * would be the worst possible trade.
 */
async function congratulateFirstBot(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  botName: string
): Promise<void> {
  try {
    const { count } = await supabase
      .from("chatbot_flows")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId);

    if (count !== 1) return;

    const admin = createAdminClient();
    const to = await ownerEmail(admin, orgId);
    if (!to) return;

    await sendEmail({
      to,
      orgId,
      kind: "first_chatbot",
      dedupeKey: `${orgId}:first_chatbot`,
      body: (brand) => firstChatbotEmail(brand, { botName }),
    });
  } catch (error) {
    console.error("Could not send the first-chatbot email", error);
  }
}

/**
 * Writes a product — a new one, or an edit to one that exists.
 *
 * It only ever inserted, so a price that changed meant deleting the row
 * and typing it again. On a product imported from the Meta catalogue
 * that also throws away the content id, which is the one field that
 * makes it sendable and the one nobody remembers.
 */
export async function saveProduct(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const id = String(formData.get("id") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const sku = String(formData.get("sku") ?? "").trim() || null;
  const priceRupees = Number(formData.get("price") ?? 0);
  const stockRaw = formData.get("stock");
  const imageUrl = String(formData.get("image_url") ?? "").trim() || null;
  // The photos after the main one, from the photos field. Absent from an
  // older form, which then leaves the saved ones alone.
  const photoUrls = readPhotoUrls(formData.get("photo_urls"));
  const description = formData.has("description")
    ? String(formData.get("description") ?? "").trim() || null
    : undefined;
  // Meta's id for the same item, called "Content ID" in Commerce Manager.
  // A product without one can be listed and priced here but never sent: a
  // WhatsApp product message addresses an item by this, not by name.
  const retailerId = String(formData.get("retailer_id") ?? "").trim() || null;

  if (!name) return { ok: false, error: "Product name is required." };
  if (!Number.isFinite(priceRupees) || priceRupees < 0) {
    return { ok: false, error: "Price must be a positive number." };
  }

  const supabase = await createClient();
  const fields = {
    name,
    sku,
    price_cents: Math.round(priceRupees * 100),
    stock: stockRaw !== null && String(stockRaw).trim() !== "" ? Number(stockRaw) : null,
    image_url: imageUrl,
    retailer_id: retailerId,
    ...(description !== undefined ? { description } : {}),
  };
  // The extra photos, kept apart: the column is newer than some
  // databases, and a product must still save without it.
  const extra = photoUrls ? { photo_urls: photoUrls } : {};
  let photosWaiting = false;

  if (id) {
    // .select(), because Postgres does not error on an UPDATE whose rows
    // RLS filtered out — it reports zero rows changed and PostgREST
    // returns that as success.
    const update = (values: typeof fields) =>
      supabase.from("products").update(values).eq("id", id).eq("org_id", orgId).select("id");
    let { data, error } = await update({ ...fields, ...extra });
    if (error && isMissingColumn(error) && photoUrls) {
      photosWaiting = photoUrls.length > 0;
      ({ data, error } = await update(fields));
    }

    if (error) {
      if (error.code === "23505") return { ok: false, error: "That SKU already exists." };
      return { ok: false, error: plainWriteError(error) };
    }
    if (!data || data.length === 0) {
      return { ok: false, error: "That product no longer exists in this workspace." };
    }

    revalidatePath("/commerce");
    return { ok: true, message: photosWaiting ? PHOTOS_WAITING : "Saved." };
  }

  let { error } = await supabase.from("products").insert({ org_id: orgId, ...fields, ...extra });
  if (error && isMissingColumn(error) && photoUrls) {
    photosWaiting = photoUrls.length > 0;
    ({ error } = await supabase.from("products").insert({ org_id: orgId, ...fields }));
  }

  if (error) {
    if (error.code === "23505") return { ok: false, error: "That SKU already exists." };
    return { ok: false, error: plainWriteError(error) };
  }

  revalidatePath("/commerce");
  return { ok: true, message: photosWaiting ? PHOTOS_WAITING : "Product added." };
}

const PHOTOS_WAITING =
  "Saved with its main photo. The other photos save once the latest database update is run.";

/** The photos field's list, kept to web links. Null when the form had no such field. */
function readPhotoUrls(raw: FormDataEntryValue | null): string[] | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url.trim()))
      .map((url) => url.trim())
      .slice(0, 20);
  } catch {
    return null;
  }
}

export async function deleteProduct(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("products")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/commerce");
  return { ok: true, message: "Product deleted." };
}

export async function saveMediaAsset(formData: FormData): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();

  const name = String(formData.get("name") ?? "").trim();
  const url = String(formData.get("url") ?? "").trim();
  const mediaType = String(formData.get("media_type") ?? "image");

  if (!name) return { ok: false, error: "Name is required." };
  if (!/^https:\/\//i.test(url)) return { ok: false, error: "The URL must start with https://" };

  const supabase = await createClient();
  const { error } = await supabase.from("media_assets").insert({
    org_id: orgId,
    name,
    url,
    media_type: mediaType as "image" | "video" | "document" | "audio",
    uploaded_by: user.id,
  });

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/gallery");
  return { ok: true, message: "Media added." };
}

export async function deleteMediaAsset(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const id = String(formData.get("id") ?? "");

  // Read the object key before deleting the row — afterwards there is
  // nothing left to tell us which file to remove.
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  const { error } = await supabase
    .from("media_assets")
    .delete()
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  // Only files we uploaded. An asset added by pasting someone else's URL has
  // no storage_path and nothing of ours to clean up.
  if (asset?.storage_path) {
    const { error: storageError } = await supabase.storage
      .from("media")
      .remove([asset.storage_path]);
    // The row is already gone, so a failure here leaks a file rather than
    // breaking the delete. Worth logging, not worth failing.
    if (storageError) console.error("Deleted media row but not its file", storageError);
  }

  revalidatePath("/gallery");
  return { ok: true, message: "Media deleted." };
}

/**
 * Records a file the browser has already uploaded to the media bucket.
 *
 * The upload itself does not come through here: Vercel caps a serverless
 * request body at 4.5 MB, which is smaller than a phone photo, so the client
 * puts the file in storage directly and then calls this to make it visible.
 */
export async function recordUploadedMedia(input: {
  name: string;
  url: string;
  storagePath: string;
  mediaType: "image" | "video" | "document" | "audio";
  mimeType: string | null;
  sizeBytes: number | null;
}): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();

  const name = input.name.trim();
  if (!name) return { ok: false, error: "The file needs a name." };

  // The client chose this path, so check it belongs to the caller's org
  // rather than trusting it. Storage RLS enforces the same rule, but a row
  // pointing at another tenant's object would still be wrong.
  if (!input.storagePath.startsWith(`${orgId}/`)) {
    return { ok: false, error: "That file does not belong to this workspace." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("media_assets").insert({
    org_id: orgId,
    name,
    url: input.url,
    storage_path: input.storagePath,
    media_type: input.mediaType,
    mime_type: input.mimeType,
    size_bytes: input.sizeBytes,
    uploaded_by: user.id,
  });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/gallery");
  return { ok: true, message: `Uploaded ${name}.` };
}

/**
 * Deletes several assets at once, for the gallery's multi-select.
 */
export async function deleteMediaAssets(ids: string[]): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };

  const supabase = await createClient();

  const { data: assets } = await supabase
    .from("media_assets")
    .select("storage_path")
    .in("id", ids)
    .eq("org_id", orgId);

  const { error } = await supabase
    .from("media_assets")
    .delete()
    .in("id", ids)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  const paths = (assets ?? [])
    .map((a) => a.storage_path)
    .filter((path): path is string => Boolean(path));
  if (paths.length > 0) {
    const { error: storageError } = await supabase.storage.from("media").remove(paths);
    if (storageError) console.error("Deleted media rows but not their files", storageError);
  }

  revalidatePath("/gallery");
  return { ok: true, message: `Deleted ${ids.length} item${ids.length === 1 ? "" : "s"}.` };
}

export async function saveFlowGraph(input: {
  id: string;
  name: string;
  isActive: boolean;
  nodes: FlowNode[];
  edges: FlowEdge[];
}): Promise<ActionResult> {
  const ctx = await requireOrg();

  const name = input.name.trim();
  if (!name) return { ok: false, error: "Bot name is required." };

  // The entry node is stored rather than inferred: a graph can have several
  // trigger nodes while the canvas is being reorganised, and the runtime
  // needs one answer.
  const entry = input.nodes.find((n) => n.kind === "on_message") ?? input.nodes[0];

  const supabase = await createClient();
  const { error } = await supabase
    .from("chatbot_flows")
    .update({
      name,
      is_active: input.isActive,
      nodes: input.nodes,
      edges: input.edges,
      entry_node_id: entry?.id ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("org_id", ctx.orgId);

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "Another active bot already uses that trigger." };
    }
    return { ok: false, error: plainWriteError(error) };
  }

  revalidatePath("/chatbot");
  revalidatePath(`/chatbot/${input.id}`);
  return {
    ok: true,
    message: input.isActive ? "Saved and active." : "Saved as draft.",
  };
}

/**
 * Builds a whole bot from a plain-language description.
 *
 * Saved as a draft, always: a generated flow is a first draft with real
 * message copy in it, and nobody should discover what it says by having a
 * customer receive it.
 */
export async function generateFlowFromPrompt(
  description: string
): Promise<ActionResult & { id?: string; warnings?: string[] }> {
  const ctx = await requireOrg();
  const supabase = await createClient();

  // Generate on the org's own assistant where they have one configured, so
  // this runs on their key and their provider rather than the platform's.
  const { data: assistant } = await supabase
    .from("ai_assistants")
    .select("provider, model, api_key_encrypted, api_base_url")
    .eq("org_id", ctx.orgId)
    .not("api_key_encrypted", "is", null)
    .order("created_at")
    .limit(1)
    .maybeSingle();

  const result = await generateFlow(
    description,
    assistant
      ? {
          ...assistant,
          // Their assistant's creativity and reply length are tuned for chat
          // replies; a flow needs structure and room.
          temperature: PLATFORM_FLOW_MODEL.temperature,
          max_tokens: PLATFORM_FLOW_MODEL.max_tokens,
          org_id: ctx.orgId,
        }
      : { ...PLATFORM_FLOW_MODEL, org_id: ctx.orgId }
  );

  if (!result.ok) return { ok: false, error: result.error };

  const entryNodeId =
    result.graph.nodes.find((node) => node.kind === "on_message")?.id ??
    result.graph.nodes[0]?.id ??
    null;

  const { data, error } = await supabase
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name: result.name,
      trigger_type: "keyword",
      nodes: result.graph.nodes,
      edges: result.graph.edges,
      entry_node_id: entryNodeId,
      is_active: false,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/chatbot");
  return { ok: true, id: data.id, warnings: result.warnings, message: "Bot built." };
}

export async function createFlow(): Promise<ActionResult & { id?: string }> {
  const ctx = await requireOrg();
  const supabase = await createClient();

  // A new bot opens with a trigger already placed. An empty canvas gives no
  // hint that a flow must start from one.
  const triggerId = `on_message_${Date.now().toString(36)}`;
  const { data, error } = await supabase
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name: "Untitled bot",
      trigger_type: "keyword",
      nodes: [
        {
          id: triggerId,
          kind: "on_message",
          position: { x: 120, y: 180 },
          data: { keywords: [], fuzzy: false, sensitivity: 80 },
        },
      ],
      edges: [],
      entry_node_id: triggerId,
      is_active: false,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/chatbot");
  return { ok: true, id: data.id, message: "Bot created." };
}

/**
 * A working example flow, not an empty canvas.
 *
 * The fastest way to understand what the builder can do is to open something
 * that already runs: a keyword trigger, a button message, and a branch per
 * button — including a handoff, which is the outlet people most often forget
 * to wire and then wonder why "talk to a human" does nothing.
 */
export async function createStarterFlow(): Promise<ActionResult & { id?: string }> {
  const ctx = await requireOrg();
  const supabase = await createClient();

  const stamp = Date.now().toString(36);
  const trigger = `on_message_${stamp}`;
  const greet = `send_buttons_${stamp}`;
  const services = `send_text_${stamp}`;
  const human = `handoff_${stamp}`;
  const bye = `send_text_bye_${stamp}`;

  const buttons = [
    { id: `btn_more_${stamp}`, title: "Tell me more" },
    { id: `btn_human_${stamp}`, title: "Talk to a human" },
    { id: `btn_no_${stamp}`, title: "Not now" },
  ];

  const nodes: FlowNode[] = [
    {
      id: trigger,
      kind: "on_message",
      position: { x: 80, y: 220 },
      data: { keywords: ["hi", "hey", "hello"], fuzzy: true, sensitivity: 80 },
    },
    {
      id: greet,
      kind: "send_buttons",
      position: { x: 420, y: 180 },
      data: {
        body: "Hi! Thanks for getting in touch. What can I help you with?",
        footer: "",
        buttons,
      },
    },
    {
      id: services,
      kind: "send_text",
      position: { x: 820, y: 60 },
      data: { body: "Here is what we do — tell me which part interests you and I'll go deeper." },
    },
    {
      id: human,
      kind: "handoff",
      position: { x: 820, y: 240 },
      data: { body: "Of course — putting you through to the team now." },
    },
    {
      id: bye,
      kind: "send_text",
      position: { x: 820, y: 400 },
      data: { body: "No problem. Message us any time." },
    },
  ];

  const edges: FlowEdge[] = [
    { id: `e_trigger_${stamp}`, source: trigger, target: greet, sourceHandle: null },
    { id: `e_more_${stamp}`, source: greet, target: services, sourceHandle: buttons[0].id },
    { id: `e_human_${stamp}`, source: greet, target: human, sourceHandle: buttons[1].id },
    { id: `e_no_${stamp}`, source: greet, target: bye, sourceHandle: buttons[2].id },
  ];

  const { data, error } = await supabase
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name: "Example bot",
      trigger_type: "keyword",
      nodes,
      edges,
      entry_node_id: trigger,
      // Draft on purpose: dropping an example bot into live traffic without
      // the owner reading it first is not a favour.
      is_active: false,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/chatbot");
  return { ok: true, id: data.id, message: "Example bot created as a draft. Open it and read it before publishing." };
}

/**
 * The relay: somebody on your team reports a person, that person's
 * contact gets the message.
 *
 * Built because it is the shape of a whole class of real work that the
 * builder could not express at all until "Find Someone Else" and "Message
 * Someone Else" existed. A teacher writes in that a student has not
 * joined; the parent needs telling, and today a human reads the teacher's
 * message and retypes it. Same shape as a driver reporting a failed
 * delivery to the customer, or a technician reporting a missed visit.
 *
 * The confirm step is deliberate and stays. The flow is about to message
 * somebody's parent, and a mistyped name should cost a "no" rather than a
 * phone call to the wrong family.
 */
export async function createRelayFlow(): Promise<ActionResult & { id?: string }> {
  const ctx = await requireOrg();
  const supabase = await createClient();

  const stamp = Date.now().toString(36);
  const trigger = `on_message_${stamp}`;
  const ask = `ask_question_${stamp}`;
  const find = `find_contact_${stamp}`;
  const confirm = `send_buttons_${stamp}`;
  const notify = `notify_number_${stamp}`;
  const done = `send_text_done_${stamp}`;
  const failed = `send_text_failed_${stamp}`;
  const missing = `send_text_missing_${stamp}`;
  const cancelled = `send_text_cancel_${stamp}`;

  const buttons = [
    { id: `btn_yes_${stamp}`, title: "Yes, send it" },
    { id: `btn_no_${stamp}`, title: "No, cancel" },
  ];

  const nodes: FlowNode[] = [
    {
      id: trigger,
      kind: "on_message",
      position: { x: 60, y: 260 },
      data: { keywords: ["absent", "not joined", "missing"], fuzzy: true, sensitivity: 80 },
    },
    {
      id: ask,
      kind: "ask_question",
      position: { x: 360, y: 260 },
      data: {
        body: "Which student? Send their full name or roll number.",
        variable: "student",
        retry: "Sorry — send the student's full name or roll number.",
      },
    },
    {
      id: find,
      kind: "find_contact",
      position: { x: 680, y: 260 },
      data: { search: "{{student}}", searchIn: "name", fieldName: "", prefix: "found" },
    },
    {
      id: missing,
      kind: "send_text",
      position: { x: 1000, y: 460 },
      data: { body: "{{found.problem}}\n\nCheck the name and send ABSENT again." },
    },
    {
      id: confirm,
      kind: "send_buttons",
      position: { x: 1000, y: 200 },
      data: {
        body:
          "Found {{found.name}}. Message their parent on {{found.parent_wa}} to say they have not joined the class?",
        footer: "",
        buttons,
      },
    },
    {
      id: notify,
      kind: "notify_number",
      position: { x: 1360, y: 120 },
      data: {
        to: "{{found.parent_wa}}",
        templateName: "student_absent",
        language: "en_US",
        variables: "{{found.name}}, {{sender.name}}",
      },
    },
    {
      id: done,
      kind: "send_text",
      position: { x: 1700, y: 40 },
      data: { body: "Done — {{found.name}}'s parent has been messaged." },
    },
    {
      id: failed,
      kind: "send_text",
      position: { x: 1700, y: 220 },
      data: { body: "That did not go through: {{notify.problem}}" },
    },
    {
      id: cancelled,
      kind: "send_text",
      position: { x: 1360, y: 340 },
      data: { body: "Cancelled — nothing was sent." },
    },
  ];

  const edges: FlowEdge[] = [
    { id: `e_t_${stamp}`, source: trigger, target: ask, sourceHandle: null },
    { id: `e_a_${stamp}`, source: ask, target: find, sourceHandle: null },
    { id: `e_found_${stamp}`, source: find, target: confirm, sourceHandle: "found" },
    { id: `e_miss_${stamp}`, source: find, target: missing, sourceHandle: "not_found" },
    { id: `e_yes_${stamp}`, source: confirm, target: notify, sourceHandle: buttons[0].id },
    { id: `e_no_${stamp}`, source: confirm, target: cancelled, sourceHandle: buttons[1].id },
    { id: `e_sent_${stamp}`, source: notify, target: done, sourceHandle: "sent" },
    { id: `e_fail_${stamp}`, source: notify, target: failed, sourceHandle: "failed" },
  ];

  const { data, error } = await supabase
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name: "Report an absent student",
      trigger_type: "keyword",
      nodes,
      edges,
      entry_node_id: trigger,
      // A draft, always. It messages parents, and two things have to be
      // true before it should: the student contacts need a parent number
      // saved, and the template has to exist and be approved.
      is_active: false,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/chatbot");
  return {
    ok: true,
    id: data.id,
    message:
      "Created as a draft. Two things before you switch it on: save each student's parent number as the detail parent_wa, and have a template named student_absent approved.",
  };
}

/**
 * Recreates a flow from the JSON that the row menu exports.
 *
 * Deliberately strict about shape but forgiving about extras: a file from a
 * later version of the builder should still import, minus anything this
 * version does not understand.
 */
export async function importFlow(raw: string): Promise<ActionResult & { id?: string }> {
  const ctx = await requireOrg();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "That is not valid JSON. Export a bot first to see the expected shape." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "That file does not describe a bot." };
  }

  const source = parsed as { name?: unknown; nodes?: unknown; edges?: unknown };
  const nodes = Array.isArray(source.nodes) ? (source.nodes as FlowNode[]) : null;
  if (!nodes || nodes.length === 0) {
    return { ok: false, error: "That file has no nodes, so there is nothing to import." };
  }

  const known = new Set(NODE_DEFS.map((d) => d.kind));
  const unknown = nodes.find((n) => !n || typeof n !== "object" || !known.has(n.kind));
  if (unknown) {
    return {
      ok: false,
      error: `This file contains a node type this version does not know${
        unknown.kind ? ` ("${unknown.kind}")` : ""
      }.`,
    };
  }

  const edges = Array.isArray(source.edges) ? (source.edges as FlowEdge[]) : [];
  const entry = nodes.find((n) => n.kind === "on_message") ?? nodes[0];
  const name = typeof source.name === "string" && source.name.trim() ? source.name.trim() : "Imported bot";

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name,
      trigger_type: "keyword",
      nodes,
      edges,
      entry_node_id: entry?.id ?? null,
      // Never import straight into live traffic.
      is_active: false,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/chatbot");
  return { ok: true, id: data.id, message: `Imported "${name}" as a draft.` };
}

// ------------------------------------------------------- Scheduled messages

/**
 * Writes a message now for delivery later.
 *
 * Checked here rather than at send time: a message that turns out to be
 * unsendable at nine tomorrow morning fails when nobody is watching, and
 * the whole reason it was scheduled is that nobody would be.
 */
export async function scheduleMessage(formData: FormData): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();

  const contactId = String(formData.get("contact_id") ?? "").trim();
  const typed = String(formData.get("wa_id") ?? "").trim();
  const connectionId = String(formData.get("connection_id") ?? "").trim();

  const supabase = await createClient();

  // A contact from the picker wins over a typed number: it is the one with
  // a conversation attached, and a plain message can only go inside one.
  let waId = typed;
  let contactLabel = "";
  if (contactId) {
    const { data: contact } = await supabase
      .from("contacts")
      .select("wa_id, name")
      .eq("id", contactId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (contact?.wa_id) waId = contact.wa_id;
    contactLabel = contact?.name || contact?.wa_id || "";
  }

  // A template, when one is named.
  //
  // This is the case the screen could not express before, and the one
  // most people actually want: WhatsApp only delivers plain text within
  // 24 hours of the customer's own last message, so a follow-up next
  // week is exactly the message that needs a template.
  const templateName = String(formData.get("template_name") ?? "").trim();
  let templateLanguage = "en";
  const templateVariables: string[] = [];
  let body = String(formData.get("body") ?? "");

  if (templateName) {
    const { data: template } = await supabase
      .from("message_templates")
      .select("name, language, body_text, status")
      .eq("org_id", orgId)
      .eq("name", templateName)
      .eq("status", "approved")
      .maybeSingle();

    if (!template) {
      return {
        ok: false,
        error: `"${templateName}" is not an approved template on this workspace. Pick one from the list, or sync your templates first.`,
      };
    }

    templateLanguage = template.language || "en";

    const needed = variableCount(template.body_text ?? "");
    for (let index = 1; index <= needed; index += 1) {
      templateVariables.push(String(formData.get(`var_${index}`) ?? "").trim());
    }

    const blank = templateVariables.findIndex((value) => !value);
    if (blank !== -1) {
      return {
        ok: false,
        error: `This template needs ${needed} value${needed === 1 ? "" : "s"}. Fill in the one for {{${blank + 1}}}.`,
      };
    }

    // The readable text, stored so the list on screen and the record in
    // the inbox say what was sent rather than a template name.
    body = fillVariables(template.body_text ?? "", templateVariables);
  }

  const checked = checkScheduled({
    waId,
    body,
    sendAt: String(formData.get("send_at") ?? ""),
  });

  if (!checked.ok) return { ok: false, error: checked.error };

  // Whether a plain message can arrive at all, asked now rather than at
  // send time.
  //
  // Every failed row on the Scheduled screen was this: a plain message
  // to somebody who had never written, which WhatsApp will never
  // deliver. The rule was already known and already enforced — just two
  // days later, on a screen nobody was watching. A template is exempt,
  // so this only runs when none was picked.
  let caveat = "";
  if (!templateName) {
    const { data: conversation } = await supabase
      .from("conversations")
      .select("last_inbound_at, contacts!inner(wa_id)")
      .eq("org_id", orgId)
      .eq("contacts.wa_id", checked.waId)
      .order("last_inbound_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    const reach = plainMessageReach({
      lastInboundAt: conversation?.last_inbound_at ?? null,
      sendAt: checked.sendAt,
      contactLabel,
    });

    if (!reach.ok) return { ok: false, error: reach.error };
    caveat = reach.warning ?? "";
  }

  const { error } = await supabase.from("scheduled_messages").insert({
    org_id: orgId,
    contact_id: contactId || null,
    wa_id: checked.waId,
    connection_id: connectionId || null,
    body: checked.body,
    template_name: templateName || null,
    template_language: templateLanguage,
    template_variables: templateVariables,
    send_at: checked.sendAt.toISOString(),
    created_by: user.id,
  });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/scheduled");
  const when = checked.sendAt.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return {
    ok: true,
    message: caveat ? `Scheduled for ${when}. ${caveat}` : `Scheduled for ${when}.`,
  };
}

/** Stops one that has not gone yet. */
export async function cancelScheduledMessage(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return { ok: false, error: "No message given." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("scheduled_messages")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId)
    // Only a pending one. Cancelling something already delivered would be
    // a lie on the screen about what the customer received.
    .eq("status", "pending");

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/scheduled");
  return { ok: true, message: "Cancelled. It will not be sent." };
}

/**
 * Adds the starter questions a workspace has not got yet.
 *
 * An FAQ bot with nothing in it answers nothing, and the blank form does
 * not show what a good entry looks like — least of all the keywords,
 * which are the whole mechanism and the field people leave empty. Six
 * real ones make the feature work in a click and double as worked
 * examples to edit.
 */
export async function addFaqStarters(): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { data: existing } = await supabase
    .from("faq_entries")
    .select("question")
    .eq("org_id", orgId);

  const toAdd = availableStarters((existing ?? []).map((row) => row.question));
  if (toAdd.length === 0) {
    return { ok: false, error: "All the starter questions are already in this workspace." };
  }

  const { error } = await supabase.from("faq_entries").insert(
    toAdd.map((starter) => ({
      org_id: orgId,
      question: starter.question,
      answer: starter.answer,
      keywords: starter.keywords,
      category: starter.category,
    }))
  );

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/faq-bot");
  return {
    ok: true,
    message: `Added ${toAdd.length} question${toAdd.length === 1 ? "" : "s"}. Edit the answers to match your business — the keywords decide when each one is used.`,
  };
}
