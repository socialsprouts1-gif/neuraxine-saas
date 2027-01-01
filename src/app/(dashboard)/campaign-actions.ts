"use server";

import { revalidatePath } from "next/cache";
import { selectWithCards, type SelectOutcome } from "@/lib/template-fetch";
import { plainWriteError } from "@/lib/data-error";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { loadEntitlement, loadUsage } from "@/lib/entitlement";
import { checkLimit } from "@/lib/limits";
import { resolveConnection, listActiveConnections, describe } from "@/lib/connections";
import {
  createMessageTemplate,
  deleteMessageTemplate,
  describeMetaError,
  isUnseenObject,
  listMessageTemplates,
  manageableWabaIds,
  MetaApiError,
  type MetaTemplateSummary,
  uploadTemplateHeaderSample,
} from "@/lib/meta-whatsapp";
import { diagnoseWabaMismatch } from "@/lib/waba-mismatch";
import { metaErrorDetail, fbtraceId } from "@/lib/meta-errors";
import { describeReadiness, templateReadiness } from "@/lib/template-readiness";
import { diagnoseTemplateAccess, describeWabaKind } from "@/lib/template-diagnosis";
import { templateSendable } from "@/lib/template-components";
import {
  buildComponents,
  normaliseName,
  validateTemplate,
  type ButtonSpec,
  type TemplateSpec,
} from "@/lib/template-spec";
import type { CarouselButton, CarouselCard } from "@/lib/carousel";
import {
  templateFieldsFromComponents,
  needsUnpacking,
  storableHeaderFormat,
  resolveTemplateShape,
} from "@/lib/template-unpack";
import { variableCount } from "@/lib/template-variables";
import { normaliseWaId } from "@/lib/audience";
import { dispatchDueCampaigns } from "@/lib/campaign-dispatch";
import { canSendAgain } from "@/lib/campaign-retry";
import { backfillCampaignInbox } from "@/lib/campaign-backfill";
import type { ActionResult } from "./actions";
import type { Database, TemplateCategory, TemplateStatus } from "@/types/database";

// Templates go to Meta for review; campaigns queue recipients that a
// dispatcher sends. Nothing here sends a message directly — a campaign that
// blocks a form submission for ten thousand sends is a campaign that times
// out halfway through with no record of where it got to.

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * The number to act on, and a usable token.
 *
 * Templates live on a WhatsApp Business Account, so which number is chosen
 * decides which account the template lands in. Callers pass a connection id
 * where the operator picked one; otherwise the workspace default wins.
 */
async function wabaCredentials(
  supabase: Client,
  orgId: string,
  connectionId?: string | null
): Promise<
  { wabaId: string; phoneNumberId: string; appId: string; token: string } | { error: string }
> {
  const connection = await resolveConnection(supabase, orgId, { connectionId });
  if ("error" in connection) return { error: connection.error };
  return {
    wabaId: connection.wabaId,
    phoneNumberId: connection.phoneNumberId,
    appId: connection.metaAppId,
    token: connection.accessToken,
  };
}

function readButtons(raw: string): ButtonSpec[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? (parsed as ButtonSpec[]) : [];
  } catch {
    return [];
  }
}

/**
 * The carousel cards, out of the form.
 *
 * Fields are read back one by one rather than trusted wholesale: this
 * arrives as JSON from a browser, and a card with an extra key or a
 * number where a string belongs would be submitted to Meta as-is and
 * refused with nothing that names the card.
 */
function readCards(raw: string): CarouselCard[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const card = entry as Record<string, unknown>;
      return [
        {
          imageUrl: typeof card.imageUrl === "string" ? card.imageUrl : "",
          body: typeof card.body === "string" ? card.body : "",
          samples: Array.isArray(card.samples) ? card.samples.map(String) : [],
          urls: Array.isArray(card.urls) ? card.urls.map(String) : [],
        },
      ];
    });
  } catch {
    return [];
  }
}

function readCardButtons(raw: string): CarouselButton[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const button = entry as Record<string, unknown>;
      return [
        {
          type: button.type === "URL" ? ("URL" as const) : ("QUICK_REPLY" as const),
          text: typeof button.text === "string" ? button.text : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

// --- templates ------------------------------------------------------------

/**
 * Saves a template row against the account it belongs to.
 *
 * Templates are unique per account, not per workspace: two connected
 * accounts can each hold one called "marketing_", and keying only on the
 * name lets a sync overwrite one with the other. The account column arrives
 * with a migration, so a database without it falls back to the old key —
 * losing the distinction, but never the row.
 */
type TemplateInsert = Database["public"]["Tables"]["message_templates"]["Insert"];

async function upsertTemplate(
  supabase: Client,
  wabaId: string,
  row: TemplateInsert
): Promise<{ id: string } | { error: string }> {
  const withAccount = await supabase
    .from("message_templates")
    .upsert({ ...row, waba_id: wabaId }, { onConflict: "org_id,waba_id,name,language" })
    .select("id")
    .maybeSingle();

  if (!withAccount.error && withAccount.data) return withAccount.data;

  const fallback = await supabase
    .from("message_templates")
    .upsert(row, { onConflict: "org_id,name,language" })
    .select("id")
    .maybeSingle();

  if (fallback.error) return { error: fallback.error.message };
  if (!fallback.data) return { error: "The template could not be saved." };
  return fallback.data;
}



// Codes where Meta is refusing the account rather than the template.
// 100/2388339 is the bare "WhatsApp accounts cannot be used with this API";
// 200 and 10 are the permission refusals. Anything else — a name clash, a
// bad variable, an unreadable header file — is about the submission, and
// pointing at Meta settings for those would be the same wrong turn in the
// opposite direction.
const ACCOUNT_LEVEL_SUBCODES = new Set(["100:2388339"]);

/**
 * When the account refuses and everything checkable is in order.
 *
 * The diagnosis returning nothing means "none of the gates I can see are
 * shut", which is not the same as "fine" — and left unsaid it reads as the
 * app having no idea, which is where an operator starts rewriting a body
 * that was never the problem. This names the one test that settles it, and
 * it is a test they can run without us: Meta's own dashboard posts to the
 * same endpoint with the same account. If it is refused there too, nothing
 * in this codebase can change the answer.
 */
const NOTHING_LEFT_TO_CHECK =
  "every check this app can run came back clear: the number is on the account, Meta reports the account approved and the business verified, and the stored token can list the templates on it — which is the same permission creating one needs, so the permission is not the problem either. That leaves a refusal only Meta can explain. Open Meta's whole answer below and quote its fbtrace_id to WhatsApp support; it identifies this exact request in their logs.";

/**
 * The way round a refusal this app cannot lift.
 *
 * Creating a template and using one are different permissions on Meta's
 * side, and only the first is refused here — WhatsApp Manager posts the
 * same template to the same account and it is accepted. So the template
 * itself is never out of reach; it just has to be typed somewhere else
 * once. Sync pulls it back, campaigns use it, and nothing downstream knows
 * the difference. Worth saying on the failure itself: an operator staring
 * at a refusal has no reason to guess that the button on the next screen
 * finishes the job.
 */
const CREATE_IT_IN_META_INSTEAD =
  "You can still use this template: create it in Meta → WhatsApp Manager → Message templates, then press Sync on this page. It will appear here with its review status and campaigns can send it — only creating it from inside this app is refused.";
const ACCOUNT_LEVEL_CODES = new Set([10, 200]);

function isAccountLevel(error: unknown): boolean {
  if (!(error instanceof MetaApiError)) return false;
  const { code, subcode } = metaErrorDetail(error.body);
  if (code === null) return false;
  if (ACCOUNT_LEVEL_CODES.has(code)) return true;
  return subcode !== null && ACCOUNT_LEVEL_SUBCODES.has(`${code}:${subcode}`);
}

/**
 * The account check, on a path that has already failed.
 *
 * Never throws and never delays a verdict it cannot reach: the operator is
 * waiting on an error message, and a diagnosis that fails is worth less
 * than the message they are waiting for.
 */
/**
 * The other WhatsApp accounts this workspace has numbers on.
 *
 * Templates belong to an account, so a refusal on one says nothing about
 * the others — and with four numbers connected, "try a different one" is
 * only useful advice if it names which.
 */
async function otherAccounts(
  supabase: Client,
  orgId: string,
  currentWabaId: string
): Promise<string | null> {
  try {
    const connections = await listActiveConnections(supabase, orgId);
    const others = connections.filter((connection) => connection.wabaId !== currentWabaId);
    if (others.length === 0) return null;

    // One line per distinct account, not per number: two numbers on one
    // account are one alternative, not two.
    const byWaba = new Map<string, string[]>();
    for (const connection of others) {
      const labels = byWaba.get(connection.wabaId) ?? [];
      labels.push(describe(connection));
      byWaba.set(connection.wabaId, labels);
    }

    const listed = [...byWaba.entries()]
      .map(([wabaId, labels]) => `${labels.join(" / ")} (account ${wabaId})`)
      .join("; ");

    return `This workspace also has ${listed}. Templates belong to an account, so switching the number at the top of this form creates it on a different one — worth trying before going to Meta.`;
  } catch {
    return null;
  }
}

async function diagnoseSilently(credentials: {
  wabaId: string;
  phoneNumberId: string;
  appId: string;
  token: string;
}): Promise<string | null> {
  try {
    return await diagnoseTemplateAccess({
      wabaId: credentials.wabaId,
      phoneNumberId: credentials.phoneNumberId,
      appId: credentials.appId,
      accessToken: credentials.token,
    });
  } catch {
    return null;
  }
}

/**
 * Saves a template and submits it to Meta for review.
 *
 * The local row is written first with status 'pending': a template that
 * reached Meta but not the database would be invisible here and
 * un-resubmittable, which is the worse of the two failures.
 */
export async function submitTemplate(
  formData: FormData
): Promise<
  ActionResult & {
    id?: string;
    detail?: string;
    blockedByAccount?: boolean;
    wabaId?: string;
    trace?: string;
  }
> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const spec: TemplateSpec = {
    name: normaliseName(String(formData.get("name") ?? "")),
    language: String(formData.get("language") ?? "en_US"),
    category: String(formData.get("category") ?? "UTILITY") as TemplateSpec["category"],
    headerFormat: String(formData.get("header_format") ?? "NONE") as TemplateSpec["headerFormat"],
    headerText: String(formData.get("header_text") ?? ""),
    headerMediaUrl: String(formData.get("header_media_url") ?? ""),
    body: String(formData.get("body") ?? ""),
    footer: String(formData.get("footer") ?? ""),
    buttons: readButtons(String(formData.get("buttons") ?? "[]")),
    samples: String(formData.get("samples") ?? "")
      .split("\n")
      .map((sample) => sample.trim()),
    cards: readCards(String(formData.get("cards") ?? "[]")),
    cardButtons: readCardButtons(String(formData.get("card_buttons") ?? "[]")),
  };

  const validation = validateTemplate(spec);
  if (!validation.ok) return { ok: false, error: validation.errors.join(" ") };

  // Which WhatsApp Business Account the template is created on. Templates
  // belong to an account, not to a workspace, so with more than one number
  // connected "the default" is a guess the operator cannot see or correct.
  const connectionId = String(formData.get("connection_id") ?? "").trim() || null;

  const credentials = await wabaCredentials(supabase, orgId, connectionId);
  if ("error" in credentials) return { ok: false, error: credentials.error };

  // A media header's sample has to reach Meta as bytes, not as a link. Do
  // it before anything is written locally: a template row saved as pending
  // against an upload that never happened is a row that can only ever fail.
  let headerHandle: string | undefined;
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(spec.headerFormat)) {
    try {
      headerHandle = await uploadTemplateHeaderSample(
        credentials.appId,
        credentials.token,
        spec.headerMediaUrl.trim()
      );
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof MetaApiError
            ? `Meta would not accept the header file: ${describeMetaError(error.status, error.body)}`
            : error instanceof Error
              ? error.message
              : "The header file could not be uploaded to Meta.",
      };
    }
  }

  // One upload per card, same as a media header: Meta will not fetch a
  // picture from a link at creation time, for a card any more than for a
  // header. Done before anything is written, so a half-uploaded carousel
  // never becomes a pending row that can only fail.
  const cardHandles: string[] = [];
  for (const [index, card] of spec.cards.entries()) {
    try {
      cardHandles.push(
        await uploadTemplateHeaderSample(credentials.appId, credentials.token, card.imageUrl.trim())
      );
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof MetaApiError
            ? `Meta would not accept the picture on card ${index + 1}: ${describeMetaError(error.status, error.body)}`
            : error instanceof Error
              ? `Card ${index + 1}: ${error.message}`
              : `The picture on card ${index + 1} could not be uploaded to Meta.`,
      };
    }
  }

  const components = buildComponents(spec, headerHandle, cardHandles);

  const saved = await upsertTemplate(supabase, credentials.wabaId, {
        org_id: orgId,
        name: spec.name,
        language: spec.language,
        category: spec.category,
        status: "pending",
        components_json: components,
        header_format: spec.headerFormat,
        header_text: spec.headerText,
        header_media_url: spec.headerMediaUrl,
        body_text: spec.body,
        footer_text: spec.footer,
        buttons: spec.buttons,
        variable_samples: spec.samples.filter(Boolean),
        cards: spec.cards,
        card_buttons: spec.cardButtons,
        rejected_reason: null,
        updated_at: new Date().toISOString(),
  });

  if ("error" in saved) return { ok: false, error: saved.error };

  try {
    let usedWabaId = credentials.wabaId;
    let corrected = "";

    const payload = {
      name: spec.name,
      language: spec.language,
      category: spec.category,
      components,
    };

    let result;
    try {
      result = await createMessageTemplate(usedWabaId, credentials.token, payload);
    } catch (first) {
      // "Meta cannot see that item with this access token" — error 100,
      // subcode 33. The commonest cause by far is that the account id
      // saved against this number is not the account the number is
      // really on, which the token itself can settle. When there is
      // exactly one other answer, take it: the alternative is a
      // paragraph asking a salon owner to open Business Settings.
      const mismatch =
        first instanceof MetaApiError && isUnseenObject(first)
          ? diagnoseWabaMismatch(usedWabaId, await manageableWabaIds(credentials.token))
          : { kind: "unknown" as const };

      if (mismatch.kind !== "use_instead") throw first;

      result = await createMessageTemplate(mismatch.wabaId, credentials.token, payload);
      usedWabaId = mismatch.wabaId;
      corrected = mismatch.message;

      // Persisted, so the next template, every campaign and every sync
      // go to the right account too — otherwise this heals one submit
      // and nothing else.
      await supabase
        .from("waba_connections")
        .update({ waba_id: usedWabaId })
        .eq("org_id", orgId)
        .eq("phone_number_id", credentials.phoneNumberId);

      await supabase
        .from("message_templates")
        .update({ waba_id: usedWabaId })
        .eq("id", saved.id);
    }

    await supabase
      .from("message_templates")
      .update({
        waba_template_id: result.id,
        status: result.status.toLowerCase() === "approved" ? "approved" : "pending",
        last_synced_at: new Date().toISOString(),
      })
      .eq("id", saved.id);

    revalidatePath("/templates");
    revalidatePath("/integrations");
    return {
      ok: true,
      id: saved.id,
      message: corrected
        ? `${corrected} Approval usually takes minutes, sometimes a day.`
        : "Submitted to Meta. Approval usually takes minutes, sometimes a day.",
    };
  } catch (error) {
    // The whole envelope, once, where it can be read. describeMetaError
    // deliberately never shows raw JSON to an operator, but a template
    // rejection Meta explains only in a subcode is undiagnosable without it,
    // and asking someone to reproduce the failure to learn its cause wastes
    // a submission each time.
    if (error instanceof MetaApiError) {
      console.error(
        "Template rejected by Meta",
        JSON.stringify({
          name: spec.name,
          wabaId: credentials.wabaId,
          status: error.status,
          body: error.body,
        })
      );
    }

    const described =
      error instanceof MetaApiError
        ? describeMetaError(error.status, error.body)
        : error instanceof Error
          ? error.message
          : "Meta refused the template.";

    // Which account refused it. Without this an account-level rejection reads
    // as a fault in the template, and the operator edits text that was never
    // the problem.
    //
    // And then the answer, in place. Every cause of a template refusal that
    // is not the template — an account still under review, an unverified
    // business, a token that may send from the account but not manage it —
    // is one Graph call away and none of them are visible from here. Making
    // someone leave a dialog they have just filled in, find a diagnostic on
    // another page and run it against the right number is a round trip that
    // this can simply take on their behalf. Only for the codes that are
    // about the account: a genuinely malformed template should not send
    // anyone looking at their Meta settings.
    const verdict = isAccountLevel(error)
      ? ((await diagnoseSilently(credentials)) ?? NOTHING_LEFT_TO_CHECK)
      : null;

    // When every gate reads as open, the remaining question is which
    // account this actually is. A portfolio can hold the WhatsApp Business
    // app beside real Cloud API accounts, and several with the same name,
    // so naming it — and naming the other accounts this workspace could
    // create on instead — turns a dead end into a next step.
    const whichAccount =
      verdict === NOTHING_LEFT_TO_CHECK
        ? await describeWabaKind(credentials.wabaId, credentials.token).catch(() => null)
        : null;

    const elsewhere =
      verdict === NOTHING_LEFT_TO_CHECK ? await otherAccounts(supabase, orgId, credentials.wabaId) : null;

    const reason = [
      `${described} (WhatsApp Business Account ${credentials.wabaId})`,
      verdict ? `— ${verdict}` : "",
      whichAccount ?? "",
      elsewhere ?? "",
      verdict ? CREATE_IT_IN_META_INSTEAD : "",
    ]
      .filter(Boolean)
      .join(" ");

    // Kept as a draft with the reason attached, so it can be fixed and
    // resubmitted rather than retyped.
    await supabase
      .from("message_templates")
      .update({ status: "draft", rejected_reason: reason })
      .eq("id", saved.id);

    revalidatePath("/templates");

    // Meta's whole envelope, alongside the sentence. The reason a template is
    // refused lives in subcode and error_data, which the readable wording
    // deliberately drops — and asking someone to go and press a separate
    // diagnostic costs another round trip they should not have to make.
    return {
      ok: false,
      error: reason,
      detail: error instanceof MetaApiError ? JSON.stringify(error.body, null, 2) : undefined,
      // Pulled out of the envelope rather than left inside it. This is the
      // one value WhatsApp support can act on, and the message has been
      // telling people to quote it while it sat in collapsed JSON nobody
      // opened.
      trace: error instanceof MetaApiError ? (fbtraceId(error.body) ?? undefined) : undefined,
      // Lets the dialog offer the route that works instead of only saying
      // it in a paragraph nobody finishes reading.
      blockedByAccount: verdict !== null,
      wabaId: credentials.wabaId,
    };
  }
}

/**
 * Reconciles local rows with what Meta says.
 *
 * Approval happens asynchronously and Meta does not call us, so this is the
 * only way a template stops saying "pending" hours after it went live.
 */
export async function syncTemplates(): Promise<ActionResult & { synced?: number }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  // Every account, not just the default one. Templates belong to a WhatsApp
  // Business Account, so syncing one account leaves every template on the
  // others invisible here — including ones created in WhatsApp Manager,
  // which is the whole reason someone presses this button.
  const connections = await listActiveConnections(supabase, orgId);
  if (connections.length === 0) {
    return { ok: false, error: "No active WhatsApp number to read templates from." };
  }

  const seen = new Set<string>();
  const remote: Array<{ waba: string; template: MetaTemplateSummary }> = [];
  const problems: string[] = [];

  for (const connection of connections) {
    // Two numbers on one account would otherwise be read twice.
    if (seen.has(connection.wabaId)) continue;
    seen.add(connection.wabaId);

    const resolved = await resolveConnection(supabase, orgId, { connectionId: connection.id });
    if ("error" in resolved) {
      problems.push(resolved.error);
      continue;
    }

    try {
      for (const template of await listMessageTemplates(connection.wabaId, resolved.accessToken)) {
        remote.push({ waba: connection.wabaId, template });
      }
    } catch (error) {
      // One unreadable account must not hide every template on the others.
      problems.push(
        `${describe(connection)}: ${
          error instanceof MetaApiError
            ? describeMetaError(error.status, error.body)
            : "could not be read."
        }`
      );
    }
  }

  if (remote.length === 0 && problems.length > 0) {
    return { ok: false, error: problems.join(" ") };
  }

  const now = new Date().toISOString();
  let synced = 0;

  // What is already stored, so Meta's copy fills gaps rather than
  // overwriting wording somebody edited here.
  const { data: existing } = await supabase
    .from("message_templates")
    .select("name, language, body_text, header_format")
    .eq("org_id", orgId);

  const storedBy = new Map(
    (existing ?? []).map((row) => [`${row.name}:${row.language}`, row] as const)
  );

  for (const { waba, template } of remote) {
    const status = template.status?.toLowerCase() ?? "pending";

    // Unpacked into the columns that actually send.
    //
    // Sync stored the whole component array and nothing else, and every
    // sender reads body_text and header_format. With those empty the
    // campaign validator counted zero variables, the dispatcher sent
    // zero parameters, and Meta refused every recipient with 132000 —
    // "number of localizable_params (0) does not match the expected
    // number of params (1)". A template made in WhatsApp Manager could
    // therefore never be campaigned against.
    const fields = templateFieldsFromComponents(template.components);
    const stored = storedBy.get(`${template.name}:${template.language}`);
    const fill = !stored || needsUnpacking(stored, fields);

    const saved = await upsertTemplate(supabase, waba, {
      org_id: orgId,
      name: template.name,
      language: template.language,
      category: normaliseCategory(template.category),
      // Meta reports states the column has to allow; anything unexpected
      // is stored as pending rather than failing the whole sync.
      status: normaliseStatus(status),
      waba_template_id: template.id,
      rejected_reason: template.rejected_reason ?? null,
      components_json: template.components ?? [],
      ...(fill
        ? {
            body_text: fields.bodyText,
            header_format: storableHeaderFormat(fields.headerFormat),
            header_text: fields.headerText ?? undefined,
          }
        : {}),
      last_synced_at: now,
      updated_at: now,
    });
    if (!("error" in saved)) synced += 1;
  }

  revalidatePath("/templates");
  return {
    ok: true,
    synced,
    message: `Synced ${synced} template${synced === 1 ? "" : "s"} from ${seen.size} account${
      seen.size === 1 ? "" : "s"
    }.${problems.length > 0 ? ` ${problems.join(" ")}` : ""}`,
  };
}

export async function removeTemplate(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const id = String(formData.get("id") ?? "");

  const { data: template } = await supabase
    .from("message_templates")
    .select("name, waba_template_id")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!template) return { ok: false, error: "That template is not in this workspace." };

  // Delete at Meta first: a local row removed while the template still
  // exists there blocks the name from being reused, with nothing on screen
  // to explain why.
  if (template.waba_template_id) {
    const credentials = await wabaCredentials(supabase, orgId);
    if (!("error" in credentials)) {
      try {
        await deleteMessageTemplate(credentials.wabaId, credentials.token, template.name);
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof MetaApiError
              ? describeMetaError(error.status, error.body)
              : "Meta would not delete that template.",
        };
      }
    }
  }

  const { error } = await supabase
    .from("message_templates")
    .delete()
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/templates");
  return { ok: true, message: "Template deleted." };
}

// --- campaigns ------------------------------------------------------------

export type Audience =
  | { kind: "all" }
  | { kind: "tag"; value: string }
  | { kind: "group"; value: string }
  | {
      kind: "numbers";
      waIds: string[];
      /**
       * Names from an uploaded sheet, by wa_id. Saved as contacts before
       * the campaign is queued so the replies land on a person instead of
       * a bare number nobody in the inbox recognises.
       */
       names?: Record<string, string>;
    };

/**
 * Creates a campaign and queues its recipients.
 *
 * Queuing rather than sending: the dispatcher owns delivery, so a campaign
 * of ten thousand survives a page close, a timeout and a redeploy, and
 * always knows exactly who it has already reached.
 */
/** The columns a campaign needs off a template, cards included. */
interface CampaignTemplateRow {
  id: string;
  name: string;
  status: string;
  body_text: string | null;
  header_format: string | null;
  header_text: string | null;
  header_media_url: string | null;
  components_json: unknown;
  /** Absent on a database that has not had the carousel migration. */
  cards?: unknown;
}

export async function createCampaign(input: {
  name: string;
  templateId: string;
  variables: string[];
  audience: Audience;
  /** Which number to send from; null uses the workspace default. */
  connectionId?: string | null;
  scheduledAt: string | null;
  steps: Array<{ templateId: string; delayHours: number; variables: string[] }>;
}): Promise<ActionResult & { id?: string; queued?: number }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  if (!input.name.trim()) return { ok: false, error: "Give the campaign a name." };
  if (!input.templateId) return { ok: false, error: "Pick a template." };

  // Asked for with the carousel cards, and again without them on a
  // database that has not had the migration yet — so a workspace with no
  // catalogs keeps sending exactly as it did.
  const { data: template } = await selectWithCards<CampaignTemplateRow>(
    "id, name, status, body_text, header_format, header_text, header_media_url, components_json",
    (fields) =>
      supabase
        .from("message_templates")
        .select(fields)
        .eq("id", input.templateId)
        .eq("org_id", orgId)
        // The field list is a runtime string, so the client cannot infer
        // the row. Named once here instead.
        .maybeSingle() as unknown as PromiseLike<SelectOutcome<CampaignTemplateRow>>
  );

  if (!template) return { ok: false, error: "That template is not in this workspace." };

  // A template still with Meta may be campaigned against: the dispatcher
  // holds its recipients until approval lands and then sends them. Only a
  // template that will never become sendable is refused here — otherwise
  // the builder offers a choice this rejects a click later.
  if (templateReadiness(template.status) === "blocked") {
    return { ok: false, error: describeReadiness(template.status)! };
  }

  // Counted from Meta's own copy where there is one, so the builder asks
  // for the values the send will actually need. Reading our column alone
  // counted zero on a template synced from WhatsApp Manager, so nobody
  // was ever asked — and the send then failed for every recipient.
  const shape = resolveTemplateShape(template);
  const needed = variableCount(shape.bodyText);
  const filled = input.variables.filter((value) => value.trim()).length;
  if (filled < needed) {
    return { ok: false, error: `This template needs ${needed} variable value(s).` };
  }

  // A template with a media header and no media saved against it cannot
  // be sent to anybody, so it is refused before an audience is queued
  // rather than after every recipient has been marked failed.
  const unsendable = templateSendable(shape);
  if (unsendable) return { ok: false, error: unsendable };

  // An uploaded contacts sheet becomes contacts first, so resolveAudience
  // finds them a moment later and every recipient carries a contact id.
  // Doing it the other way round queues the numbers as strangers and
  // leaves the names in a file nobody imports twice.
  if (input.audience.kind === "numbers" && input.audience.names) {
    await saveSheetContacts(supabase, orgId, input.audience.waIds, input.audience.names);
  }

  // Resolve the audience to concrete numbers before creating anything, so a
  // campaign never exists with nobody to send to.
  const recipients = await resolveAudience(supabase, orgId, input.audience);
  if ("error" in recipients) return { ok: false, error: recipients.error };
  if (recipients.rows.length === 0) {
    return { ok: false, error: "That audience has nobody in it." };
  }

  const scheduled = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (scheduled && Number.isNaN(scheduled.getTime())) {
    return { ok: false, error: "That schedule date is not valid." };
  }

  // The whole audience is checked against the allowance before a single
  // recipient is queued. A limit discovered halfway through a broadcast
  // has already half-sent it, which leaves the customer having paid for a
  // campaign that reached an arbitrary fraction of their list.
  const [entitlement, usage] = await Promise.all([
    loadEntitlement(supabase, orgId),
    loadUsage(supabase, orgId),
  ]);
  // Each step is another message to everybody.
  const wanted = recipients.rows.length * (1 + input.steps.length);
  const allowance = checkLimit(
    "messages",
    entitlement.limits.message_limit,
    usage.messages,
    wanted
  );
  if (!allowance.ok) return { ok: false, error: allowance.reason ?? "Over the plan's limit." };

  const { data: campaign, error } = await supabase
    .from("campaigns")
    .insert({
      org_id: orgId,
      name: input.name.trim(),
      template_id: input.templateId,
      variables: input.variables,
      audience: input.audience as unknown as Record<string, unknown>,
      connection_id: input.connectionId ?? null,
      status: scheduled ? "scheduled" : "running",
      scheduled_at: scheduled?.toISOString() ?? null,
      started_at: scheduled ? null : new Date().toISOString(),
      is_drip: input.steps.length > 0,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: plainWriteError(error) };

  for (const [index, step] of input.steps.entries()) {
    await supabase.from("campaign_steps").insert({
      org_id: orgId,
      campaign_id: campaign.id,
      template_id: step.templateId,
      step_index: index + 1,
      delay_hours: step.delayHours,
      variables: step.variables,
    });
  }

  const sendAfter = (scheduled ?? new Date()).toISOString();
  // Chunked because a single insert of ten thousand rows is a request body
  // large enough to be refused.
  const CHUNK = 500;
  let queued = 0;
  for (let start = 0; start < recipients.rows.length; start += CHUNK) {
    const slice = recipients.rows.slice(start, start + CHUNK).map((row) => ({
      campaign_id: campaign.id,
      org_id: orgId,
      contact_id: row.contactId,
      wa_id: row.waId,
      step_index: 0,
      send_after: sendAfter,
      status: "pending" as const,
    }));
    const { error: insertError } = await supabase
      .from("campaign_recipients")
      .upsert(slice, { onConflict: "campaign_id,recipient_key,step_index", ignoreDuplicates: true });
    if (!insertError) queued += slice.length;
  }

  revalidatePath("/campaigns");
  return {
    ok: true,
    id: campaign.id,
    queued,
    message: scheduled
      ? `Scheduled for ${scheduled.toLocaleString()} — ${queued} recipients queued.`
      : `${queued} recipients queued. Sending starts within a minute.`,
  };
}

async function resolveAudience(
  supabase: Client,
  orgId: string,
  audience: Audience
): Promise<{ rows: Array<{ contactId: string | null; waId: string }> } | { error: string }> {
  if (audience.kind === "numbers") {
    // Match against existing contacts so a reply lands in the right thread
    // rather than creating a second conversation for the same person.
    const { data: contacts } = await supabase
      .from("contacts")
      .select("id, wa_id")
      .eq("org_id", orgId)
      .in("wa_id", audience.waIds.slice(0, 1000));

    const byWaId = new Map((contacts ?? []).map((contact) => [contact.wa_id, contact.id]));
    return {
      rows: audience.waIds.map((waId) => ({ contactId: byWaId.get(waId) ?? null, waId })),
    };
  }

  let query = supabase
    .from("contacts")
    .select("id, wa_id")
    .eq("org_id", orgId)
    // Opted-out contacts are excluded here rather than at send time: a
    // campaign should never queue someone it is not allowed to message.
    .eq("opted_out", false);

  if (audience.kind === "tag") query = query.contains("tags", [audience.value]);

  const { data, error } = await query.limit(5000);
  if (error) return { error: plainWriteError(error) };

  let rows = (data ?? []).map((contact) => ({
    contactId: contact.id,
    waId: contact.wa_id,
  }));

  if (audience.kind === "group") {
    const { data: members } = await supabase
      .from("contact_group_members")
      .select("contact_id")
      .eq("group_id", audience.value);
    const ids = new Set((members ?? []).map((member) => member.contact_id));
    rows = rows.filter((row) => ids.has(row.contactId));
  }

  return { rows };
}

/** Counts an audience without creating anything, for the review step. */
export async function previewAudience(
  audience: Audience
): Promise<ActionResult & { count?: number }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const result = await resolveAudience(supabase, orgId, audience);
  if ("error" in result) return { ok: false, error: result.error };
  return { ok: true, count: result.rows.length };
}

/**
 * Saves the people from an uploaded sheet as contacts.
 *
 * Only the ones not already here. A spreadsheet is the least reliable
 * source of a name in the product — exported months ago, edited by three
 * people — so it must not rename anyone, and it must not overwrite how a
 * contact was acquired either. Numbers with no name in the sheet are still
 * created, because it is the contact row, not the name, that makes a reply
 * answerable in the inbox.
 */
async function saveSheetContacts(
  supabase: Client,
  orgId: string,
  waIds: string[],
  names: Record<string, string>
): Promise<void> {
  if (waIds.length === 0) return;

  const wanted = waIds.slice(0, 5000);
  const known = new Set<string>();

  // Chunked because `in` builds a URL, and a few thousand numbers in one
  // is long enough for a proxy to refuse it.
  for (let start = 0; start < wanted.length; start += 500) {
    const { data } = await supabase
      .from("contacts")
      .select("wa_id")
      .eq("org_id", orgId)
      .in("wa_id", wanted.slice(start, start + 500));
    for (const contact of data ?? []) known.add(contact.wa_id);
  }

  const rows = wanted
    .filter((waId) => !known.has(waId))
    .map((waId) => ({
      org_id: orgId,
      wa_id: waId,
      name: names[waId]?.trim() || null,
      source: "campaign-import",
    }));

  for (let start = 0; start < rows.length; start += 500) {
    // Still an upsert rather than an insert: two people importing the same
    // sheet at once would otherwise collide on the unique index and fail
    // the whole slice over a row that is already correct.
    await supabase
      .from("contacts")
      .upsert(rows.slice(start, start + 500), { onConflict: "org_id,wa_id", ignoreDuplicates: true });
  }
}

export async function setCampaignStatus(
  id: string,
  status: "running" | "cancelled"
): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { error } = await supabase
    .from("campaigns")
    .update({
      status,
      ...(status === "running" ? { started_at: new Date().toISOString() } : {}),
    })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  if (status === "cancelled") {
    // Only the unsent ones: a cancelled campaign should not rewrite the
    // record of what already went out.
    await supabase
      .from("campaign_recipients")
      .update({ status: "failed", error: "Campaign cancelled" })
      .eq("campaign_id", id)
      .eq("status", "pending");
  }

  revalidatePath("/campaigns");
  return { ok: true, message: status === "running" ? "Campaign resumed." : "Campaign cancelled." };
}

export async function deleteCampaign(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("campaigns")
    .delete()
    .eq("id", String(formData.get("id") ?? ""))
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/campaigns");
  return { ok: true, message: "Campaign deleted." };
}

/** Used by the number-list and CSV steps of the builder. */
export async function normaliseNumbers(
  raw: string,
  countryCode: string
): Promise<{ waIds: string[]; rejected: number; duplicates: number }> {
  await requireOrg();
  const seen = new Set<string>();
  const waIds: string[] = [];
  let rejected = 0;
  let duplicates = 0;

  for (const piece of raw.split(/[\n,;\t]+/)) {
    const value = piece.trim();
    if (!value) continue;
    const waId = normaliseWaId(value, countryCode);
    if (!waId) {
      rejected += 1;
      continue;
    }
    if (seen.has(waId)) {
      duplicates += 1;
      continue;
    }
    seen.add(waId);
    waIds.push(waId);
  }

  return { waIds, rejected, duplicates };
}

const KNOWN_STATUSES = [
  "approved",
  "rejected",
  "pending",
  "disabled",
  "paused",
  "in_appeal",
] as const;

/** Meta reports states the column may not know; anything new reads as pending. */
function normaliseStatus(status: string): TemplateStatus {
  return (KNOWN_STATUSES as readonly string[]).includes(status)
    ? (status as TemplateStatus)
    : "pending";
}

function normaliseCategory(category: string | undefined): TemplateCategory {
  const upper = (category ?? "UTILITY").toUpperCase();
  return upper === "MARKETING" || upper === "AUTHENTICATION"
    ? (upper as TemplateCategory)
    : "UTILITY";
}

/**
 * Drains the campaign queue now, from the Campaigns screen.
 *
 * Campaigns queue recipients and a scheduler drains them. Vercel's Hobby
 * plan allows at most a daily cron, and this project ships no vercel.json at
 * all — so without this a campaign is created, queued, and then never sends,
 * which is indistinguishable from sending being broken.
 *
 * Sends one batch per press, the same batch the cron route sends, so a large
 * campaign is pressed a few times or left to a real scheduler.
 */
export async function sendQueuedNow(): Promise<ActionResult & { sent?: number }> {
  const { role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can send a campaign." };
  }

  const result = await dispatchDueCampaigns();
  if (result.error) return { ok: false, error: result.error };

  revalidatePath("/campaigns");

  if (result.due === 0) {
    return { ok: true, message: "Nothing is waiting to send right now." };
  }

  return {
    ok: true,
    sent: result.sent,
    message: `${
      result.failed > 0
        ? `Sent ${result.sent}, ${result.failed} failed — open the campaign to see why.`
        : `Sent ${result.sent}. Press again if more are queued.`
    }${
      result.retrying > 0
        ? ` ${result.retrying} will be tried again automatically.`
        : ""
    }`,
  };
}

/**
 * Puts campaigns that already went out into the inbox.
 *
 * Sends made before the dispatcher started logging them are in
 * campaign_recipients and nowhere the inbox reads, so the messages reached
 * real people and left no thread behind. This recovers them from the
 * delivery ledger.
 *
 * Safe to press twice: a recipient whose Meta message id is already in the
 * messages table is skipped.
 */
export async function addSentCampaignsToInbox(): Promise<ActionResult & { added?: number }> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can rebuild the inbox." };
  }

  const result = await backfillCampaignInbox(orgId);

  revalidatePath("/campaigns");
  revalidatePath("/inbox");

  if (result.scanned === 0) {
    return { ok: true, message: "No campaign has sent anything yet." };
  }

  if (result.added === 0) {
    const unmatched =
      result.unmatchable > 0
        ? ` ${result.unmatchable} older send${result.unmatchable === 1 ? "" : "s"} had no WhatsApp message id, so ${result.unmatchable === 1 ? "it" : "they"} could not be matched safely.`
        : "";
    return { ok: true, message: `Every campaign send is already in the inbox.${unmatched}` };
  }

  return {
    ok: true,
    added: result.added,
    message: `Added ${result.added} campaign message${result.added === 1 ? "" : "s"} to the inbox.`,
  };
}

/**
 * Sends a campaign again to the people it failed for, where another try
 * can change the answer.
 *
 * Never to anyone it reached (a delivery receipt), anyone still on one
 * grey tick (WhatsApp is still delivering it), and never to a number with
 * no WhatsApp or a person who turned offers off. Those fail the same way
 * every time, and repeating it is what lowers the number's quality rating.
 */
export async function retryCampaignFailures(
  campaignId: string
): Promise<ActionResult & { queued?: number }> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can send a campaign again." };
  }
  const supabase = await createClient();

  const { data: campaign } = await supabase
    .from("campaigns")
    .select("id, status")
    .eq("id", campaignId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!campaign) return { ok: false, error: "That campaign no longer exists." };
  if (campaign.status === "cancelled") {
    return { ok: false, error: "This campaign was cancelled, so it can't be sent again." };
  }

  const { data: failed, error } = await supabase
    .from("campaign_recipients")
    .select("id, status, error, failure_kind, delivered_at, read_at")
    .eq("campaign_id", campaignId)
    .eq("org_id", orgId)
    .eq("status", "failed")
    .limit(10000);
  if (error) return { ok: false, error: plainWriteError(error) };

  const ids = (failed ?? []).filter(canSendAgain).map((row) => row.id);
  if (ids.length === 0) {
    return {
      ok: true,
      queued: 0,
      message:
        (failed ?? []).length === 0
          ? "Nobody is waiting: every message in this campaign went out."
          : "None of these can be sent again. A second try would fail the same way for each of them.",
    };
  }

  const now = new Date().toISOString();
  // A person asked for this, so each gets a fresh set of tries.
  const reset = {
    status: "pending" as const,
    send_after: now,
    error: null,
    failure_kind: null,
    wa_message_id: null,
  };
  for (let start = 0; start < ids.length; start += 200) {
    const chunk = ids.slice(start, start + 200);
    let { error: updateError } = await supabase
      .from("campaign_recipients")
      .update({ ...reset, attempts: 0 })
      .in("id", chunk)
      .eq("org_id", orgId)
      .eq("status", "failed");
    // Before SQL part 55 there is no attempt count to reset.
    if (updateError && /attempts/.test(updateError.message)) {
      ({ error: updateError } = await supabase
        .from("campaign_recipients")
        .update(reset)
        .in("id", chunk)
        .eq("org_id", orgId)
        .eq("status", "failed"));
    }
    if (updateError) return { ok: false, error: plainWriteError(updateError) };
  }

  await supabase
    .from("campaigns")
    .update({ status: "running", completed_at: null, last_error: null })
    .eq("id", campaignId)
    .eq("org_id", orgId);

  // The first batch goes now; the rest follow within a minute or two.
  const result = await dispatchDueCampaigns();
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${campaignId}`);

  const queued = ids.length;
  const skipped = (failed ?? []).length - queued;
  return {
    ok: true,
    queued,
    message: `Sending again to ${queued.toLocaleString("en-IN")} ${queued === 1 ? "person" : "people"}${
      result.sent ? ` (${result.sent} already sent)` : ""
    }.${
      skipped > 0
        ? ` ${skipped.toLocaleString("en-IN")} left out: another try would fail the same way.`
        : ""
    }`,
  };
}
