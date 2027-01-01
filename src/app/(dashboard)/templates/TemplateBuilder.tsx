"use client";

import { useMemo, useState, useTransition } from "react";
import CreateAtMeta from "@/components/ui/CreateAtMeta";
import { templateHandoverFields, templateManagerUrl } from "@/lib/meta-links";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import { submitTemplate, syncTemplates } from "@/app/(dashboard)/campaign-actions";
import {
  HEADER_FORMATS,
  LIMITS,
  TEMPLATE_CATEGORIES,
  fillVariables,
  normaliseName,
  validateTemplate,
  variablesIn,
  type ButtonSpec,
  type TemplateSpec,
} from "@/lib/template-spec";
import { checkTemplateRules, rulesSummary, type RuleLevel } from "@/lib/template-rules";
import TemplateStarter from "./TemplateStarter";
import {
  CAROUSEL_LIMITS,
  emptyCard,
  type CarouselButton,
  type CarouselCard,
} from "@/lib/carousel";

const LANGUAGES = [
  ["en_US", "English (US)"],
  ["en_GB", "English (UK)"],
  ["hi", "Hindi"],
  ["mr", "Marathi"],
  ["gu", "Gujarati"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["bn", "Bengali"],
  ["ar", "Arabic"],
  ["es", "Spanish"],
  ["pt_BR", "Portuguese (BR)"],
] as const;

const CATEGORY_HELP: Record<string, string> = {
  UTILITY:
    "A message about something the customer already did — an order, a booking, an account. Cheapest, and approved fastest.",
  MARKETING:
    "Promotions, offers, anything they did not ask for. Costs more and only reaches people who opted in.",
  // Meta does not let an authentication template be written freehand — it
  // has its own fixed wording and its own copy-code button, so one made
  // here with a body of your own is refused. Said out loud, because the
  // refusal that comes back names no field and reads like a bug.
  AUTHENTICATION:
    "One-time passcodes. Meta writes these itself: create it in WhatsApp Manager (Templates → Create → Authentication) and press Sync here. A code template built on this screen will be rejected.",
};

const BLANK: TemplateSpec = {
  name: "",
  language: "en_US",
  category: "UTILITY",
  headerFormat: "NONE",
  headerText: "",
  headerMediaUrl: "",
  body: "",
  footer: "",
  buttons: [],
  samples: [],
  cards: [],
  cardButtons: [],
};

/** A template already on an account, for spotting a copy before Meta does. */
export interface ExistingTemplate {
  wabaId: string;
  language: string;
  body: string;
}

/** A number the template can be created on. */
export interface TemplateTarget {
  id: string;
  label: string;
  wabaId: string;
  isDefault: boolean;
}

export default function TemplateBuilder({
  onClose,
  initial,
  numbers = [],
  /**
   * Set when the template already exists at Meta. Meta will not accept a
   * second template under the same name, so an edit here has to become a
   * new one — and saying that up front beats letting the submission fail.
   */
  liveAtMeta = false,
  existing = [],
}: {
  onClose: () => void;
  initial?: TemplateSpec;
  /** Every active number, so the account can be seen and chosen. */
  numbers?: TemplateTarget[];
  liveAtMeta?: boolean;
  existing?: ExistingTemplate[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [trace, setTrace] = useState<string | null>(null);
  // Set when Meta refused the account rather than the template, which is
  // the one failure a person cannot fix by editing anything on this form.
  const [blockedWaba, setBlockedWaba] = useState<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [syncing, startSync] = useTransition();
  // What the library or the AI writer just filled in, said once above the form.
  const [starterNote, setStarterNote] = useState<string | null>(null);

  const editing = initial !== undefined;
  const originalName = initial?.name ?? "";

  const [spec, setSpec] = useState<TemplateSpec>(initial ?? BLANK);
  const isCarousel = spec.cards.length > 0;

  /**
   * Switching between a plain message and a catalog.
   *
   * Turning a catalog on clears the header, footer and message-level
   * buttons in the same move, rather than leaving them filled in and
   * invisible: Meta refuses a carousel that carries any of them, and a
   * field somebody cannot see is a field they cannot clear.
   *
   * Two cards to begin with, because one card is not a carousel and
   * starting at one means the first thing the form says is an error.
   */
  const setCarousel = (on: boolean) => {
    setSpec((current) =>
      on
        ? {
            ...current,
            headerFormat: "NONE",
            headerText: "",
            headerMediaUrl: "",
            footer: "",
            buttons: [],
            cards: current.cards.length > 0 ? current.cards : [emptyCard(), emptyCard()],
            cardButtons:
              current.cardButtons.length > 0
                ? current.cardButtons
                : [{ type: "URL", text: "View" }],
          }
        : { ...current, cards: [], cardButtons: [] }
    );
  };

  // Default to the workspace default, falling back to the only one there is.
  const [target, setTarget] = useState<string>(
    () => (numbers.find((number) => number.isDefault) ?? numbers[0])?.id ?? ""
  );
  const chosen = numbers.find((number) => number.id === target) ?? null;

  const set = <K extends keyof TemplateSpec>(key: K, value: TemplateSpec[K]) =>
    setSpec((current) => ({ ...current, [key]: value }));

  const bodyVariables = useMemo(() => variablesIn(spec.body), [spec.body]);
  const validation = useMemo(
    () => validateTemplate({ ...spec, name: normaliseName(spec.name) }),
    [spec]
  );

  // What a reviewer at Meta would object to, live as it is typed. Copies
  // are only looked for on the account it is going to, in its language:
  // Meta allows the same text on another account or in another language.
  const rules = useMemo(
    () =>
      checkTemplateRules(
        { ...spec, name: normaliseName(spec.name) },
        {
          existingBodies: editing
            ? []
            : existing
                .filter((item) => item.wabaId === chosen?.wabaId && item.language === spec.language)
                .map((item) => item.body),
        }
      ),
    [spec, existing, chosen, editing]
  );

  const applyStarter = (next: TemplateSpec, note: string) => {
    setSpec(next);
    setStarterNote(note);
    setError(null);
    setDetail(null);
    setBlockedWaba(null);
  };

  const addButton = (type: ButtonSpec["type"]) => {
    const button: ButtonSpec =
      type === "URL"
        ? { type: "URL", text: "", url: "" }
        : type === "PHONE_NUMBER"
          ? { type: "PHONE_NUMBER", text: "", phone_number: "" }
          : { type: "QUICK_REPLY", text: "" };
    set("buttons", [...spec.buttons, button]);
  };

  const updateButton = (index: number, patch: Partial<ButtonSpec>) =>
    set(
      "buttons",
      spec.buttons.map((button, position) =>
        position === index ? ({ ...button, ...patch } as ButtonSpec) : button
      )
    );

  const nameUnchanged = normaliseName(spec.name) === normaliseName(originalName);

  const submit = () => {
    setError(null);
    setDetail(null);

    if (liveAtMeta && nameUnchanged) {
      setError(
        "This template already exists on your WhatsApp Business Account, and Meta does not allow replacing one under the same name. Give it a new name to submit these changes as a separate template."
      );
      return;
    }

    const data = new FormData();
    if (target) data.set("connection_id", target);
    data.set("name", normaliseName(spec.name));
    data.set("language", spec.language);
    data.set("category", spec.category);
    data.set("header_format", spec.headerFormat);
    data.set("header_text", spec.headerText);
    data.set("header_media_url", spec.headerMediaUrl);
    data.set("body", spec.body);
    data.set("footer", spec.footer);
    data.set("buttons", JSON.stringify(spec.buttons));
    data.set("samples", spec.samples.join("\n"));
    data.set("cards", JSON.stringify(spec.cards));
    data.set("card_buttons", JSON.stringify(spec.cardButtons));

    startTransition(async () => {
      const result = await submitTemplate(data);
      if (!result.ok) {
        setError(result.error ?? "Meta refused the template.");
        setDetail(result.detail ?? null);
        setTrace(result.trace ?? null);
        setBlockedWaba(result.blockedByAccount ? (result.wabaId ?? null) : null);
        return;
      }
      router.refresh();
      onClose();
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 overflow-y-auto p-4 md:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? "Edit template" : "Create template"}
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <div className="glass-card w-full max-w-5xl mx-auto p-6">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h3 className="text-lg font-semibold">
              {editing ? "Edit template" : "Create template"}
            </h3>
            <p className="text-xs text-white/45 mt-1.5 leading-relaxed max-w-xl">
              {liveAtMeta
                ? "This one is already on your WhatsApp Business Account. Meta will not replace a template under the same name, so save these changes under a new name."
                : "Meta reviews every template before it can be sent. Most come back in minutes; marketing ones can take a day."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-label="Close"
            className="p-2 rounded-lg text-white/40 hover:text-white hover:bg-white/8 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Which account this lands on. A template belongs to a WhatsApp
            Business Account, not to a workspace, so with more than one number
            connected the target was previously an invisible guess — and an
            account-level rejection then reads as a fault in the template. */}
        {numbers.length > 0 && (
          <div className="mb-6 rounded-xl border border-white/10 bg-white/4 p-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="text-xs text-white/50" htmlFor="template-target">
                Create on
              </label>
              {numbers.length === 1 ? (
                <span className="text-sm font-medium">{numbers[0].label}</span>
              ) : (
                <select
                  id="template-target"
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                  className="bg-white/5 border border-white/12 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-accent/50"
                >
                  {numbers.map((number) => (
                    <option key={number.id} value={number.id}>
                      {number.label}
                      {number.isDefault ? " · default" : ""}
                    </option>
                  ))}
                </select>
              )}
              {chosen && (
                <span className="text-[12px] text-white/35 font-mono">
                  WABA {chosen.wabaId}
                </span>
              )}
            </div>
            <p className="text-[12px] text-white/35 mt-2 leading-relaxed">
              Templates live on the WhatsApp Business Account, not on this workspace. One
              approved here is not available on your other numbers.
            </p>
          </div>
        )}

        {!editing && <TemplateStarter onUse={applyStarter} language={spec.language} />}

        {starterNote && (
          <p className="mb-5 text-[13px] text-accent-ink" role="status">
            {starterNote}
          </p>
        )}

        <div className="grid lg:grid-cols-[1fr_320px] gap-6 items-start">
          <div className="space-y-5">
            <div className="grid md:grid-cols-2 gap-4">
              <Field label="Template name" hint="Lowercase and underscores. Meta requires it.">
                <input
                  value={spec.name}
                  onChange={(event) => set("name", event.target.value)}
                  onBlur={() => set("name", normaliseName(spec.name))}
                  placeholder="order_shipped"
                  className={input}
                />
                {spec.name && normaliseName(spec.name) !== spec.name && (
                  <span className="block text-[12px] text-accent2-ink mt-1">
                    Will be saved as {normaliseName(spec.name)}
                  </span>
                )}
              </Field>

              <Field label="Language">
                <select
                  value={spec.language}
                  onChange={(event) => set("language", event.target.value)}
                  className={input}
                >
                  {LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code} className="bg-[var(--surface-3)]">
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Category">
              <div className="grid sm:grid-cols-3 gap-2">
                {TEMPLATE_CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => set("category", category)}
                    className={`text-left p-3 rounded-xl border transition-colors ${
                      spec.category === category
                        ? "border-accent/50 bg-accent/8"
                        : "border-white/10 bg-white/3 hover:border-white/20"
                    }`}
                  >
                    <div className="text-sm font-medium capitalize">
                      {category.toLowerCase()}
                    </div>
                  </button>
                ))}
              </div>
              <p className="text-[12px] text-white/40 mt-2 leading-relaxed">
                {CATEGORY_HELP[spec.category]}
              </p>
            </Field>

            {/* Plain message, or a catalog.
                A switch rather than a checkbox buried in the header
                section: it changes which of the fields below exist at
                all, because Meta allows a carousel no header, no footer
                and no message-level buttons. */}
            <Field
              label="Message type"
              hint="A catalog is one message, then cards your customer swipes through."
            >
              <div className="grid sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCarousel(false)}
                  className={`text-left p-3 rounded-xl border transition-colors ${
                    !isCarousel
                      ? "border-accent/50 bg-accent/8"
                      : "border-white/10 bg-white/3 hover:border-white/20"
                  }`}
                >
                  <div className="text-sm font-semibold">Plain message</div>
                  <div className="text-[12px] text-white/45 mt-0.5 leading-snug">
                    Text, one picture, buttons.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setCarousel(true)}
                  className={`text-left p-3 rounded-xl border transition-colors ${
                    isCarousel
                      ? "border-accent/50 bg-accent/8"
                      : "border-white/10 bg-white/3 hover:border-white/20"
                  }`}
                >
                  <div className="text-sm font-semibold">Catalog</div>
                  <div className="text-[12px] text-white/45 mt-0.5 leading-snug">
                    Up to 10 swipeable cards, each with its own picture and button.
                  </div>
                </button>
              </div>
            </Field>

            {isCarousel && (
              <CardEditor
                cards={spec.cards}
                buttons={spec.cardButtons}
                onCards={(cards) => set("cards", cards)}
                onButtons={(buttons) => set("cardButtons", buttons)}
                input={input}
              />
            )}

            {!isCarousel && (
            <Field label="Header" hint="Optional. One variable at most, and only in text.">
              <div className="flex flex-wrap gap-1.5 mb-2">
                {HEADER_FORMATS.map((format) => (
                  <button
                    key={format}
                    type="button"
                    onClick={() => set("headerFormat", format)}
                    className={`px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                      spec.headerFormat === format
                        ? "border-accent/50 bg-accent/10 text-accent-ink"
                        : "border-white/10 text-white/50 hover:border-white/25"
                    }`}
                  >
                    {format === "NONE" ? "None" : format.charAt(0) + format.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
              {spec.headerFormat === "TEXT" && (
                <input
                  value={spec.headerText}
                  onChange={(event) => set("headerText", event.target.value)}
                  maxLength={LIMITS.headerText}
                  placeholder="Order update"
                  className={input}
                />
              )}
              {["IMAGE", "VIDEO", "DOCUMENT"].includes(spec.headerFormat) && (
                <input
                  value={spec.headerMediaUrl}
                  onChange={(event) => set("headerMediaUrl", event.target.value)}
                  placeholder="https://your-domain/sample.jpg"
                  className={input}
                />
              )}
            </Field>
            )}

            <Field
              label="Body"
              hint={`${spec.body.length}/${LIMITS.body}. Use {{1}}, {{2}} for anything that changes per person.`}
            >
              <textarea
                value={spec.body}
                onChange={(event) => set("body", event.target.value)}
                rows={5}
                maxLength={LIMITS.body}
                placeholder="Hi {{1}}, your order {{2}} has shipped and should arrive in 3-5 days."
                className={`${input} resize-y leading-relaxed`}
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[1, 2, 3, 4].map((index) => (
                  <button
                    key={index}
                    type="button"
                    onClick={() => set("body", `${spec.body}{{${index}}}`)}
                    className="text-[12px] px-2 py-1 rounded-lg border border-white/12 text-white/50 hover:text-white hover:border-white/25"
                  >
                    + {`{{${index}}}`}
                  </button>
                ))}
              </div>
            </Field>

            {bodyVariables.length > 0 && (
              <Field
                label="Example values"
                hint="Meta reviews the template with these filled in. They are not sent."
              >
                <div className="space-y-2">
                  {bodyVariables.map((variable, index) => (
                    <div key={variable} className="flex items-center gap-2">
                      <code className="text-[12px] text-accent2-ink w-12 flex-shrink-0">
                        {`{{${variable}}}`}
                      </code>
                      <input
                        value={spec.samples[index] ?? ""}
                        onChange={(event) => {
                          const next = [...spec.samples];
                          next[index] = event.target.value;
                          set("samples", next);
                        }}
                        placeholder={index === 0 ? "Vivek" : "#1234"}
                        className={input}
                      />
                    </div>
                  ))}
                </div>
              </Field>
            )}

            {!isCarousel && (
            <Field label="Footer" hint="Optional, no variables. Often an opt-out line.">
              <input
                value={spec.footer}
                onChange={(event) => set("footer", event.target.value)}
                maxLength={LIMITS.footer}
                placeholder="Reply STOP to opt out"
                className={input}
              />
            </Field>
            )}

            {!isCarousel && (
            <Field label="Buttons" hint="Up to 3 quick replies, 2 links and 1 call button.">
              <div className="space-y-2">
                {spec.buttons.map((button, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] uppercase tracking-wider text-white/35 w-20 flex-shrink-0">
                      {button.type === "QUICK_REPLY"
                        ? "Reply"
                        : button.type === "URL"
                          ? "Link"
                          : "Call"}
                    </span>
                    <input
                      value={button.text}
                      onChange={(event) => updateButton(index, { text: event.target.value })}
                      maxLength={LIMITS.buttonText}
                      placeholder="Button label"
                      className={`${input} flex-1 min-w-[8rem]`}
                    />
                    {button.type === "URL" && (
                      <input
                        value={button.url}
                        onChange={(event) =>
                          updateButton(index, { url: event.target.value } as Partial<ButtonSpec>)
                        }
                        placeholder="https://…"
                        className={`${input} flex-1 min-w-[10rem]`}
                      />
                    )}
                    {button.type === "PHONE_NUMBER" && (
                      <input
                        value={button.phone_number}
                        onChange={(event) =>
                          updateButton(index, {
                            phone_number: event.target.value,
                          } as Partial<ButtonSpec>)
                        }
                        placeholder="+91…"
                        className={`${input} flex-1 min-w-[10rem]`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        set("buttons", spec.buttons.filter((_, position) => position !== index))
                      }
                      aria-label="Remove button"
                      className="p-2 rounded-lg text-white/30 hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5 mt-2">
                {(
                  [
                    ["QUICK_REPLY", "Quick reply"],
                    ["URL", "Link"],
                    ["PHONE_NUMBER", "Call"],
                  ] as const
                ).map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => addButton(type)}
                    className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-white/12 text-white/55 hover:text-white hover:border-white/25"
                  >
                    <Plus className="w-3 h-3" />
                    {label}
                  </button>
                ))}
              </div>
            </Field>
            )}
          </div>

          {/* Preview */}
          <div className="lg:sticky lg:top-4">
            <div className="text-[12px] font-semibold uppercase tracking-widest text-white/35 mb-2">
              Preview
            </div>
            <Preview spec={spec} />

            {!validation.ok && (
              <ul className="mt-4 space-y-1.5">
                {validation.errors.map((message) => (
                  <li key={message} className="text-[12px] text-[#FACC15] leading-relaxed">
                    • {message}
                  </li>
                ))}
              </ul>
            )}

            {spec.body.trim() && <RulesCheck issues={rules} />}

            {/* When Meta will not take it, the way through — not the
                reason why.
                ------------------------------------------------------------
                An account whose token cannot manage its own WhatsApp
                Business Account cannot create templates through the API,
                and nothing in this product changes that. What this screen
                can do is open the right page of the right account and
                hand over the exact words, which takes a minute and always
                works. The refusal itself is not shown at all: it is a
                paragraph about System Users and assets, and the person
                reading it runs a salon. */}
            {blockedWaba ? (
              <div className="mt-4">
                <CreateAtMeta
                  what="template"
                  url={templateManagerUrl(blockedWaba)}
                  fields={templateHandoverFields({
                    name: normaliseName(spec.name),
                    category: spec.category,
                    language: spec.language,
                    header: spec.headerFormat === "TEXT" ? spec.headerText : "",
                    body: spec.body,
                    footer: spec.footer,
                    buttons: spec.buttons.map((button) => button.text),
                  })}
                  syncing={syncing}
                  note={syncNote}
                  onSynced={() =>
                    startSync(async () => {
                      const result = await syncTemplates();
                      setSyncNote(result.message ?? result.error ?? null);
                      router.refresh();
                    })
                  }
                />
              </div>
            ) : (
              error && (
                <div className="mt-4">
                  <p className="text-xs text-red-400 leading-relaxed" role="alert">
                    {error}
                  </p>

                  {/* Meta's own reference, for whoever can use it. Shut
                      by default, like every other technical detail in
                      this product. */}
                  {(trace || detail) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[12px] text-white/40 hover:text-white/65 list-none">
                        Technical details
                      </summary>
                      {trace && (
                        <p className="text-[11.5px] text-white/50 mt-2 break-all font-mono">
                          Meta reference: {trace}
                        </p>
                      )}
                      {detail && (
                        <pre className="mt-2 text-[11px] leading-relaxed bg-black/40 border border-white/10 rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap break-words text-white/60">
                          {detail}
                        </pre>
                      )}
                    </details>
                  )}
                </div>
              )
            )}

            <button
              type="button"
              onClick={submit}
              disabled={pending || !validation.ok}
              className="btn-primary w-full justify-center mt-4 disabled:opacity-40"
            >
              {pending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {pending
                ? "Submitting…"
                : liveAtMeta
                  ? "Submit as a new template"
                  : "Submit for review"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const LEVEL_STYLE: Record<RuleLevel, { label: string; className: string }> = {
  refused: { label: "Will be refused", className: "bg-[#F87171]/15 text-[#F87171]" },
  risky: { label: "Often rejected", className: "bg-[#FACC15]/15 text-[#FACC15]" },
  tip: { label: "Tip", className: "bg-white/8 text-white/60" },
};

/** Meta's review, checked before Meta does it. */
function RulesCheck({ issues }: { issues: ReturnType<typeof checkTemplateRules> }) {
  const clean = issues.length === 0;
  return (
    <div
      className={`mt-4 rounded-xl border p-3 ${
        clean ? "border-accent/25 bg-accent/[0.06]" : "border-white/10 bg-white/[0.03]"
      }`}
    >
      <div className="text-[12px] font-semibold uppercase tracking-widest text-white/40">
        Meta rules check
      </div>
      <p className={`text-[13px] mt-1 ${clean ? "text-accent-ink" : "text-white/80"}`}>
        {rulesSummary(issues)}
      </p>
      {!clean && (
        <ul className="mt-2.5 space-y-2">
          {issues.map((issue) => (
            <li key={issue.message} className="text-[12px] text-white/65 leading-relaxed">
              <span
                className={`inline-block text-[10.5px] font-semibold px-1.5 py-0.5 rounded mr-1.5 ${LEVEL_STYLE[issue.level].className}`}
              >
                {LEVEL_STYLE[issue.level].label}
              </span>
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the customer will see, with the example values filled in. */
function Preview({ spec }: { spec: TemplateSpec }) {
  const body = fillVariables(spec.body, spec.samples);
  const header = fillVariables(spec.headerText, spec.samples);

  return (
    <div className="rounded-xl bg-[#0B141A] border border-white/10 p-3">
      <div className="rounded-lg bg-[#1F2C34] p-3 max-w-[16rem]">
        {spec.headerFormat === "TEXT" && header && (
          <div className="text-sm font-semibold mb-1.5 text-white">{header}</div>
        )}
        {["IMAGE", "VIDEO", "DOCUMENT"].includes(spec.headerFormat) && (
          <div className="h-20 rounded-md bg-white/8 grid place-items-center text-[11px] text-white/40 mb-2">
            {spec.headerFormat.toLowerCase()}
          </div>
        )}

        <p className="text-sm text-white/90 whitespace-pre-wrap leading-relaxed">
          {body || <span className="text-white/30">Your message appears here…</span>}
        </p>

        {spec.footer && <p className="text-[12px] text-white/40 mt-2">{spec.footer}</p>}
        <div className="text-[11px] text-white/30 text-right mt-1">12:00</div>
      </div>

      {spec.buttons.length > 0 && (
        <div className="max-w-[16rem] mt-1 space-y-1">
          {spec.buttons.map((button, index) => (
            <div
              key={index}
              className="rounded-lg bg-[#1F2C34] py-2 text-center text-sm text-[#53BDEB]"
            >
              {button.text || "Button"}
            </div>
          ))}
        </div>
      )}

      {/* The cards, side by side and scrolling, which is how they
          arrive. Shown as a stack of separate bubbles they would look
          like several messages — the one thing a carousel is not. */}
      {spec.cards.length > 0 && (
        <div className="mt-2 -mx-1 px-1 flex gap-2 overflow-x-auto pb-1">
          {spec.cards.map((card, index) => (
            <div key={index} className="w-[11rem] flex-shrink-0 rounded-lg bg-[#1F2C34] overflow-hidden">
              {card.imageUrl.trim() ? (
                // Plain <img>: the picture is a link somebody is typing,
                // from any host, and next/image needs every host declared
                // in next.config before it will load one.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={card.imageUrl.trim()}
                  alt=""
                  className="w-full h-20 object-cover bg-white/5"
                />
              ) : (
                <div className="h-20 bg-white/8 grid place-items-center text-[11px] text-white/35">
                  picture
                </div>
              )}

              <p className="text-[12px] text-white/85 whitespace-pre-wrap leading-snug p-2.5">
                {fillVariables(card.body, card.samples) || (
                  <span className="text-white/30">Card {index + 1}…</span>
                )}
              </p>

              {spec.cardButtons.map((button, position) => (
                <div
                  key={position}
                  className="border-t border-white/8 py-1.5 text-center text-[12px] text-[#53BDEB]"
                >
                  {button.text || "Button"}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const input =
  "w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all";

/**
 * The cards, and the one button row they all share.
 *
 * The shared row is the whole design. Meta refuses a carousel whose
 * cards do not match — same number of buttons, same types, same order —
 * and a form with a button editor on every card is a form that produces
 * that refusal and then waits a day to report it. Here the buttons are
 * defined once and every card fills in only what is genuinely its own:
 * its picture, its words, and where its link goes.
 */
function CardEditor({
  cards,
  buttons,
  onCards,
  onButtons,
  input,
}: {
  cards: CarouselCard[];
  buttons: CarouselButton[];
  onCards: (cards: CarouselCard[]) => void;
  onButtons: (buttons: CarouselButton[]) => void;
  input: string;
}) {
  const urlButtons = buttons.filter((button) => button.type === "URL");

  const patch = (index: number, change: Partial<CarouselCard>) =>
    onCards(cards.map((card, position) => (position === index ? { ...card, ...change } : card)));

  const move = (index: number, by: number) => {
    const to = index + by;
    if (to < 0 || to >= cards.length) return;
    const next = [...cards];
    [next[index], next[to]] = [next[to], next[index]];
    onCards(next);
  };

  return (
    <div className="space-y-4">
      {/* One row, for every card. */}
      <Field
        label="Button on every card"
        hint="Meta needs all the cards built the same way, so the buttons are set once here."
      >
        <div className="space-y-2">
          {buttons.map((button, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <select
                value={button.type}
                onChange={(event) =>
                  onButtons(
                    buttons.map((entry, position) =>
                      position === index
                        ? { ...entry, type: event.target.value as CarouselButton["type"] }
                        : entry
                    )
                  )
                }
                className={`${input} w-28 flex-shrink-0`}
              >
                <option value="URL" className="bg-[var(--surface-3)]">
                  Link
                </option>
                <option value="QUICK_REPLY" className="bg-[var(--surface-3)]">
                  Reply
                </option>
              </select>
              <input
                value={button.text}
                onChange={(event) =>
                  onButtons(
                    buttons.map((entry, position) =>
                      position === index ? { ...entry, text: event.target.value } : entry
                    )
                  )
                }
                maxLength={CAROUSEL_LIMITS.buttonText}
                placeholder="View"
                className={`${input} flex-1 min-w-[8rem]`}
              />
              <button
                type="button"
                onClick={() => onButtons(buttons.filter((_, position) => position !== index))}
                aria-label="Remove button"
                className="p-2 rounded-lg text-white/30 hover:text-red-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {buttons.length < CAROUSEL_LIMITS.cardButtons && (
          <button
            type="button"
            onClick={() => onButtons([...buttons, { type: "QUICK_REPLY", text: "" }])}
            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 mt-2 rounded-lg border border-white/12 text-white/55 hover:text-white hover:border-white/25"
          >
            <Plus className="w-3 h-3" />
            Add a second button
          </button>
        )}
      </Field>

      <Field
        label={`Cards (${cards.length}/${CAROUSEL_LIMITS.cards})`}
        hint="What your customer swipes through. A picture, a couple of lines, and where the button goes."
      >
        <div className="space-y-3">
          {cards.map((card, index) => (
            <div
              key={index}
              className="rounded-2xl border border-white/10 bg-[var(--card-bg)] p-4 space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-[#0D110D] text-[11px] font-bold grid place-items-center flex-shrink-0">
                  {index + 1}
                </span>
                <span className="text-[13px] font-semibold flex-1">Card {index + 1}</span>
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move card ${index + 1} earlier`}
                  className="px-2 py-1 rounded-lg text-[12px] text-white/40 hover:text-white disabled:opacity-25"
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === cards.length - 1}
                  aria-label={`Move card ${index + 1} later`}
                  className="px-2 py-1 rounded-lg text-[12px] text-white/40 hover:text-white disabled:opacity-25"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => onCards(cards.filter((_, position) => position !== index))}
                  aria-label={`Remove card ${index + 1}`}
                  className="p-1.5 rounded-lg text-white/30 hover:text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <input
                value={card.imageUrl}
                onChange={(event) => patch(index, { imageUrl: event.target.value })}
                placeholder="https://your-domain/property-1.jpg"
                className={input}
              />

              <textarea
                value={card.body}
                onChange={(event) => patch(index, { body: event.target.value })}
                rows={3}
                maxLength={CAROUSEL_LIMITS.cardBody}
                placeholder={"2 & 3 BHK in Wagholi, Pune\nPrice: Rs 68,50,000"}
                className={`${input} resize-y leading-relaxed`}
              />
              <div className="text-[11px] text-white/30 text-right">
                {card.body.length}/{CAROUSEL_LIMITS.cardBody}
              </div>

              {urlButtons.map((button, position) => (
                <input
                  key={position}
                  value={card.urls[position] ?? ""}
                  onChange={(event) => {
                    const urls = [...card.urls];
                    urls[position] = event.target.value;
                    patch(index, { urls });
                  }}
                  placeholder={`Where "${button.text.trim() || "the link"}" opens for this card`}
                  className={input}
                />
              ))}
            </div>
          ))}
        </div>

        {cards.length < CAROUSEL_LIMITS.cards && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            <button
              type="button"
              onClick={() => onCards([...cards, emptyCard()])}
              className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-white/12 text-white/55 hover:text-white hover:border-white/25"
            >
              <Plus className="w-3 h-3" />
              Add a card
            </button>
            {cards.length > 0 && (
              <button
                type="button"
                // Copying the last card rather than adding a blank one:
                // ten properties differ by a few words, and retyping the
                // shape of the caption nine times is the actual work.
                onClick={() => onCards([...cards, { ...cards[cards.length - 1] }])}
                className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-white/12 text-white/55 hover:text-white hover:border-white/25"
              >
                <Plus className="w-3 h-3" />
                Copy the last one
              </button>
            )}
          </div>
        )}
      </Field>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className="block text-xs font-medium text-white/70 mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-white/35 mt-1">{hint}</span>}
    </div>
  );
}
