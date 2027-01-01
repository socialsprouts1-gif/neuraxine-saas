"use server";

import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { callProvider, type AiCallConfig, type AiTurn } from "@/lib/ai-call";
import { PLATFORM_FLOW_MODEL } from "@/lib/flow-generator";
import { validateTemplate, type TemplateSpec } from "@/lib/template-spec";
import { checkTemplateRules } from "@/lib/template-rules";
import {
  IDEA_LIMITS,
  draftToSpec,
  languageName,
  parseWriterDraft,
  writerRepairPrompt,
  writerSystemPrompt,
  writerUserPrompt,
  type WriterCategory,
} from "@/lib/template-writer";

// The AI template writer. It only ever returns a draft to the builder: a
// person reads it, edits it if they like, and presses Submit themselves.

const WRITER_TOKENS = 1200;
const WRITER_TIMEOUT_MS = 45_000;

/**
 * When the workspace has no assistant with a key of its own: the same
 * platform model the chatbot generator uses, a little warmer because this
 * writes prose for customers rather than structure.
 */
const PLATFORM_WRITER_MODEL: AiCallConfig = {
  ...PLATFORM_FLOW_MODEL,
  temperature: 0.4,
  max_tokens: WRITER_TOKENS,
};

const CATEGORIES: readonly WriterCategory[] = ["auto", "UTILITY", "MARKETING"];

export type WriterResult =
  | { ok: true; spec: TemplateSpec; notes: string[] }
  | { ok: false; error: string };

/** What still stands between this draft and Meta's approval. */
function problemsWith(spec: TemplateSpec): string[] {
  const validation = validateTemplate(spec);
  const formErrors = validation.ok ? [] : validation.errors;
  const reviewErrors = checkTemplateRules(spec)
    .filter((issue) => issue.level !== "tip")
    .map((issue) => issue.message);
  return [...formErrors, ...reviewErrors];
}

export async function writeTemplateDraft(input: {
  idea: string;
  category: string;
  language: string;
  industry?: string;
}): Promise<WriterResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const idea = String(input.idea ?? "").trim();
  if (idea.length < IDEA_LIMITS.min) {
    return { ok: false, error: "Say a little more about what the message should do." };
  }
  if (idea.length > IDEA_LIMITS.max) {
    return { ok: false, error: `Keep the description under ${IDEA_LIMITS.max} characters.` };
  }

  const category = CATEGORIES.includes(input.category as WriterCategory)
    ? (input.category as WriterCategory)
    : "auto";
  // An unknown code would be written in whatever language the model
  // guesses and then submitted under a code Meta does not know.
  const language = languageName(input.language) === input.language ? "en_US" : input.language;

  const [{ data: org }, { data: assistant }] = await Promise.all([
    supabase.from("organizations").select("name").eq("id", orgId).maybeSingle(),
    // The workspace's own assistant and key where it has one, the same
    // choice the chatbot generator makes.
    supabase
      .from("ai_assistants")
      .select("provider, model, api_key_encrypted, api_base_url")
      .eq("org_id", orgId)
      .not("api_key_encrypted", "is", null)
      .order("created_at")
      .limit(1)
      .maybeSingle(),
  ]);

  const config: AiCallConfig = assistant
    ? {
        ...assistant,
        temperature: PLATFORM_WRITER_MODEL.temperature,
        max_tokens: WRITER_TOKENS,
        org_id: orgId,
      }
    : { ...PLATFORM_WRITER_MODEL, org_id: orgId };

  const system = writerSystemPrompt();
  const turns: AiTurn[] = [
    {
      role: "user",
      text: writerUserPrompt({
        idea,
        category,
        language,
        industry: input.industry,
        businessName: org?.name ?? undefined,
      }),
    },
  ];

  const first = await callProvider(config, system, turns, { timeoutMs: WRITER_TIMEOUT_MS });
  if (!first.ok) return { ok: false, error: first.error };

  const parsed = parseWriterDraft(first.text);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  let spec = draftToSpec(parsed.draft, language);
  if (category !== "auto") spec = { ...spec, category };
  let problems = problemsWith(spec);

  // One chance to fix its own mistakes, with Meta's reasons spelled out.
  // Never more: a second refusal is shown to the person, who can edit it
  // faster than another round trip.
  if (problems.length > 0) {
    const retry = await callProvider(
      config,
      system,
      [
        ...turns,
        { role: "assistant", text: first.text },
        { role: "user", text: writerRepairPrompt(problems) },
      ],
      { timeoutMs: WRITER_TIMEOUT_MS },
    );
    const reparsed = retry.ok ? parseWriterDraft(retry.text) : null;
    if (reparsed?.ok) {
      let second = draftToSpec(reparsed.draft, language);
      if (category !== "auto") second = { ...second, category };
      const remaining = problemsWith(second);
      if (remaining.length <= problems.length) {
        spec = second;
        problems = remaining;
      }
    }
  }

  return { ok: true, spec, notes: problems };
}
