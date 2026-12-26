"use client";

import { useMemo, useState, useTransition } from "react";
import { Check, Loader2, Plus, Tag, UserCheck, UserX, Users, X } from "lucide-react";
import Modal from "@/components/ui/Modal";
import { saveReplyAudience } from "@/app/(dashboard)/portal-actions";
import {
  describeAudience,
  parseNumberList,
  readReplyAudience,
  type AudienceMode,
  type ReplyAudience,
} from "@/lib/reply-audience";

// "Who it replies to", for a chatbot and an AI assistant alike. Friends
// and family messaging a business number should not get the bot — every
// reply they get is an AI call and a Meta charge for nothing.

type Kind = "assistant" | "chatbot";

/** The workspace's other live bots, so it is plain which of them would still answer. */
export type OtherBot = { kind: Kind; name: string; audience: unknown };

const MODES: Array<{ key: AudienceMode; title: string; hint: string; icon: typeof Users }> = [
  { key: "everyone", title: "Everyone", hint: "Every person who messages", icon: Users },
  { key: "except", title: "Everyone except…", hint: "Skip friends, family or staff", icon: UserX },
  { key: "only", title: "Only these…", hint: "Just the people you list — good for testing", icon: UserCheck },
];

function AudienceForm({
  kind,
  id,
  saved,
  tags: knownTags,
  others = [],
  onSaved,
}: {
  kind: Kind;
  id: string;
  saved: unknown;
  tags: string[];
  others?: OtherBot[];
  onSaved?: (audience: ReplyAudience) => void;
}) {
  const start = readReplyAudience(saved);
  const [current, setCurrent] = useState(start);
  const [mode, setMode] = useState<AudienceMode>(start.mode);
  // A "+" only where the country code was given; a bare 10-digit number
  // shown as "+98…" would read as a different country.
  const [numbers, setNumbers] = useState(
    start.numbers.map((n) => (n.length > 10 ? `+${n}` : n)).join("\n")
  );
  const [tags, setTags] = useState<string[]>(start.tags);
  const [newTag, setNewTag] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  // Untouched, it follows the choice: a skip-list is nearly always meant
  // for every bot (friends should hear from none of them); an only-list is
  // usually one bot being tested.
  const [everywhereChoice, setEverywhere] = useState<boolean | null>(null);
  const everywhere = others.length > 0 && (everywhereChoice ?? mode === "except");
  const [otherState, setOtherState] = useState(others);

  const parsed = useMemo(() => parseNumberList(numbers), [numbers]);
  const tagOptions = useMemo(() => {
    const all = new Map(knownTags.map((tag) => [tag.toLowerCase(), tag]));
    for (const tag of tags) if (!all.has(tag.toLowerCase())) all.set(tag.toLowerCase(), tag);
    return [...all.values()];
  }, [knownTags, tags]);
  const has = (tag: string) => tags.some((t) => t.toLowerCase() === tag.toLowerCase());
  const toggle = (tag: string) =>
    setTags((list) => (has(tag) ? list.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...list, tag]));

  const addTag = () => {
    const tag = newTag.trim();
    if (tag && !has(tag)) setTags((list) => [...list, tag]);
    setNewTag("");
  };

  const save = () =>
    startTransition(async () => {
      setResult(null);
      const response = await saveReplyAudience(kind, id, { mode, numbers, tags, everywhere });
      if (response.ok) {
        const next = readReplyAudience({ mode, numbers: parsed, tags });
        setCurrent(next);
        onSaved?.(next);
        if (everywhere) setOtherState((list) => list.map((bot) => ({ ...bot, audience: next })));
      }
      setResult({ ok: response.ok, text: (response.ok ? response.message : response.error) ?? "Saved." });
    });

  const who = kind === "assistant" ? "assistant" : "chatbot";

  return (
    <div>
      <p className="text-[12.5px] text-white/50 mb-4">
        Now: <span className="font-semibold text-white/80">{describeAudience(current)}</span>
      </p>

      <div className="grid sm:grid-cols-3 gap-2.5">
        {MODES.map((option) => {
          const Icon = option.icon;
          const on = mode === option.key;
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => setMode(option.key)}
              aria-pressed={on}
              className={`text-left rounded-2xl border px-3.5 py-3 transition-colors ${
                on ? "border-accent/50 bg-accent/[0.08]" : "border-white/10 hover:border-white/25"
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Icon className={`w-4 h-4 ${on ? "text-accent-ink" : "text-white/45"}`} />
                {option.title}
              </span>
              <span className="block text-[12px] text-white/45 mt-1 leading-snug">{option.hint}</span>
            </button>
          );
        })}
      </div>

      {mode !== "everyone" && (
        <div className="mt-5 space-y-5">
          <label className="block">
            <span className="block text-xs font-medium text-white/70 mb-1.5">
              {mode === "except" ? "Numbers it should not reply to" : "Numbers it should reply to"}
            </span>
            <textarea
              value={numbers}
              onChange={(event) => setNumbers(event.target.value)}
              rows={5}
              placeholder={"+91 98765 43210\n+91 90000 12345"}
              className="w-full bg-white/5 border border-white/12 rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all resize-y leading-relaxed font-mono"
            />
            <span className="block text-[12px] text-white/35 mt-1">
              One per line, or paste a list. Include the country code (+91…).{" "}
              {parsed.length > 0 && (
                <span className="text-accent-ink font-medium">
                  {parsed.length} number{parsed.length === 1 ? "" : "s"}
                </span>
              )}
            </span>
          </label>

          <div>
            <span className="flex items-center gap-1.5 text-xs font-medium text-white/70 mb-1.5">
              <Tag className="w-3.5 h-3.5" />
              {mode === "except" ? "Or skip everyone with these tags" : "Or reply to everyone with these tags"}
            </span>
            {tagOptions.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2.5">
                {tagOptions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggle(tag)}
                    aria-pressed={has(tag)}
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12.5px] transition-colors ${
                      has(tag)
                        ? "border-accent/50 bg-accent/[0.12] text-accent-ink font-semibold"
                        : "border-white/12 text-white/55 hover:border-white/30"
                    }`}
                  >
                    {has(tag) ? <Check className="w-3 h-3" /> : null}
                    {tag}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-2 max-w-sm">
              <input
                value={newTag}
                onChange={(event) => setNewTag(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addTag();
                  }
                }}
                placeholder="e.g. friends"
                className="flex-1 min-w-0 bg-white/5 border border-white/12 rounded-xl px-3.5 py-2 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50"
              />
              <button type="button" onClick={addTag} className="btn-secondary text-sm">
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>
            <span className="block text-[12px] text-white/35 mt-1.5">
              Tag a contact in the Inbox (for example “friends”) and they are covered here
              automatically — no need to come back.
            </span>
          </div>
        </div>
      )}

      {otherState.length > 0 && (
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={everywhere}
              onChange={(event) => setEverywhere(event.target.checked)}
              className="accent-[var(--accent)] w-4 h-4 mt-0.5"
            />
            <span>
              <span className="block text-sm font-semibold">
                Use this on all my chatbots and AI assistants
              </span>
              <span className="block text-[12px] text-white/45 mt-0.5">
                Each one has its own list. Tick this so none of them replies to the people above.
              </span>
            </span>
          </label>
          <ul className="mt-3 space-y-1.5">
            {otherState.slice(0, 8).map((bot, index) => {
              const summary = describeAudience(readReplyAudience(bot.audience));
              const open = summary === "Replies to everyone";
              return (
                <li key={`${bot.kind}-${index}`} className="flex flex-wrap items-baseline gap-x-2 text-[12.5px]">
                  <span className="text-white/75 font-medium">{bot.name}</span>
                  <span className="text-white/35">{bot.kind === "assistant" ? "AI assistant" : "Chatbot"}</span>
                  <span className={open && mode !== "everyone" ? "text-[#FACC15]" : "text-white/45"}>
                    · {summary}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 mt-6 pt-5 border-t border-white/8">
        {result && (
          <p
            className={`text-sm mr-auto inline-flex items-center gap-1.5 ${result.ok ? "text-accent-ink" : "text-red-400"}`}
            role={result.ok ? "status" : "alert"}
          >
            {result.ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
            {result.text}
          </p>
        )}
        {!result && (
          <p className="text-xs text-white/35 mr-auto">
            People this {who} skips can still be answered by you in the Inbox.
          </p>
        )}
        <button type="button" onClick={save} disabled={pending} className="btn-primary disabled:opacity-60">
          {pending && <Loader2 className="w-4 h-4 animate-spin" />}
          Save
        </button>
      </div>
    </div>
  );
}

/** The card, for a page with room: the assistant editor. */
export function ReplyAudienceCard(props: {
  kind: Kind;
  id: string;
  saved: unknown;
  tags: string[];
  others?: OtherBot[];
}) {
  return (
    <section className="glass-card p-6">
      <div className="flex items-start gap-3 mb-5">
        <div className="w-9 h-9 rounded-xl bg-accent/10 border border-accent/20 grid place-items-center flex-shrink-0 text-accent-ink">
          <Users className="w-4 h-4" />
        </div>
        <div>
          <h2 className="font-semibold leading-tight">Who it replies to</h2>
          <p className="text-xs text-white/45 mt-1">
            Stop automatic replies to friends, family or staff — and the AI and Meta charges that
            come with them.
          </p>
        </div>
      </div>
      <AudienceForm {...props} />
    </section>
  );
}

/** A button that opens the same settings, for a page without room: the chatbot builder. */
export function ReplyAudienceButton(props: {
  kind: Kind;
  id: string;
  saved: unknown;
  tags: string[];
  others?: OtherBot[];
}) {
  const [open, setOpen] = useState(false);
  const [audience, setAudience] = useState(() => readReplyAudience(props.saved));
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
          audience.mode === "everyone"
            ? "border-white/12 text-white/60 hover:border-white/30"
            : "border-accent/40 bg-accent/[0.08] text-accent-ink"
        }`}
      >
        <Users className="w-3.5 h-3.5" />
        {describeAudience(audience)}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Who this chatbot replies to"
        description="Stop automatic replies to friends, family or staff — and the Meta charges that come with them."
        size="lg"
      >
        <AudienceForm {...props} saved={audience} onSaved={setAudience} />
      </Modal>
    </>
  );
}
