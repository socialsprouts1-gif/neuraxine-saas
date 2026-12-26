"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bot,
  Check,
  Copy,
  Download,
  MoreVertical,
  Pencil,
  Search,
  Trash2,
  Workflow,
} from "lucide-react";
import { toggleChatbotFlow, deleteChatbotFlow } from "../portal-actions";
import type { FlowNode } from "@/types/flow";
import NumberPicker, { type NumberOption } from "../numbers/NumberPicker";
import { useDismissableDetails } from "@/hooks/use-dismissable";

export interface BotRow {
  id: string;
  name: string;
  is_active: boolean;
  trigger_type: string;
  trigger_value: string | null;
  nodes: FlowNode[];
  edges: unknown[];
  version: number;
  connection_id: string | null;
}

// A table rather than cards: once there is more than a handful of bots the
// thing people do here is scan for one by name and flip it on or off, and
// cards make you hunt for the switch in a different place on every row.

export default function ChatbotTable({
  bots,
  numbers,
}: {
  bots: BotRow[];
  numbers: NumberOption[];
}) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return bots;
    return bots.filter(
      (bot) =>
        bot.name.toLowerCase().includes(term) ||
        bot.id.toLowerCase().includes(term) ||
        (bot.trigger_value ?? "").toLowerCase().includes(term) ||
        // Keywords are what people actually remember a bot by.
        bot.nodes.some((node) =>
          (Array.isArray(node.data?.keywords) ? (node.data.keywords as string[]) : []).some((k) =>
            k.toLowerCase().includes(term)
          )
        )
    );
  }, [bots, query]);

  const [shown, setShown] = useState<"all" | "on" | "off">("all");

  const visible = useMemo(
    () =>
      filtered.filter((bot) =>
        shown === "all" ? true : shown === "on" ? bot.is_active : !bot.is_active
      ),
    [filtered, shown]
  );

  const live = bots.filter((bot) => bot.is_active).length;

  return (
    <div className="glass-card p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-4">
        <h2 className="text-[20px] font-bold tracking-tight shrink-0">All bots</h2>

        {/* On and off, as a count you can press.
            The table used to say only how many bots existed, and "six
            bots" and "six bots, none of them switched on" are different
            situations — the second one is why somebody is on this screen
            saying the automation does not reply. */}
        <div className="flex gap-1 p-1 rounded-full bg-[color-mix(in_oklab,var(--color-white)_6%,transparent)] shrink-0">
          {([
            ["all", "All", bots.length],
            ["on", "On", live],
            ["off", "Off", bots.length - live],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setShown(key)}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-semibold transition-colors ${
                shown === key
                  ? "bg-[var(--accent)] text-[#0D110D]"
                  : "text-white/55 hover:text-[var(--color-white)]"
              }`}
            >
              {label}{" "}
              <span className={shown === key ? "opacity-70" : "text-white/35"}>{count}</span>
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-white/35 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            className="w-full bg-[color-mix(in_oklab,var(--color-white)_5%,transparent)] border border-[var(--card-border)] rounded-full pl-11 pr-4 py-2.5 text-sm text-[var(--color-white)] placeholder-white/35 focus:outline-none focus:border-accent/50 transition-all"
            placeholder="Search bots"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Cards, not rows.
          A bot is a thing you open, switch on and point at a number —
          three actions that a table squeezes into a 60px-wide column at
          the right-hand edge. On a card each one has room to say what it
          is, and the live ones are visibly different from the drafts
          without reading a status column. */}
      {visible.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((bot) => (
            <BotCard key={bot.id} bot={bot} numbers={numbers} />
          ))}
        </div>
      ) : (
        <p className="px-5 py-10 text-sm text-white/40 text-center">
          {query ? `No bots match “${query}”.` : "Nothing here."}
        </p>
      )}

      {visible.length > 0 && visible.length !== bots.length && (
        <p className="text-center text-[12.5px] text-white/35 mt-4">
          Showing {visible.length} of {bots.length}
        </p>
      )}
    </div>
  );
}

function BotCard({ bot, numbers }: { bot: BotRow; numbers: NumberOption[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const toggle = () =>
    startTransition(async () => {
      setError(null);
      const data = new FormData();
      data.set("id", bot.id);
      // The action reads the *current* state and inverts it.
      data.set("is_active", String(bot.is_active));
      const result = await toggleChatbotFlow(data);
      if (!result.ok) setError(result.error ?? "Could not change the status.");
      else router.refresh();
    });

  // What sets this bot off, read off its own trigger node. Four bots all
  // called "Untitled bot" are only told apart by this.
  const triggers = bot.nodes.flatMap((node) =>
    node.kind === "on_message" && Array.isArray(node.data?.keywords)
      ? (node.data.keywords as string[]).filter((word) => typeof word === "string" && word.trim())
      : []
  );

  const needsSteps = bot.nodes.length <= 1;

  return (
    <div
      // min-w-0 so the grid cell may shrink. A grid column is sized by
      // its content by default, so one wide control inside stretches the
      // column rather than being constrained by it. Not overflow-hidden:
      // that clipped the ⋮ menu to its first line, which hid Export,
      // Copy bot ID and Delete — the number picker is width-capped on its
      // own, so nothing needs clipping here.
      className={`rounded-[1.5rem] p-4 border transition-colors min-w-0 ${
        bot.is_active
          ? "border-[color-mix(in_oklab,var(--accent)_55%,transparent)] bg-[var(--accent-soft)]"
          : "border-[var(--card-border)] bg-[var(--card-bg)]"
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`w-11 h-11 rounded-full grid place-items-center shrink-0 ${
            bot.is_active ? "bg-[var(--accent)]" : "bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)]"
          }`}
        >
          <Bot className={`w-5 h-5 ${bot.is_active ? "text-[#0D110D]" : "text-white/45"}`} />
        </span>

        <div className="min-w-0 flex-1">
          <Link
            href={`/chatbot/${bot.id}`}
            className="font-semibold text-[15.5px] block truncate hover:underline"
          >
            {bot.name}
          </Link>
          <div className="text-[12.5px] text-white/45 mt-0.5">
            {bot.nodes.length} step{bot.nodes.length === 1 ? "" : "s"} · {bot.edges.length} link
            {bot.edges.length === 1 ? "" : "s"}
          </div>
        </div>

        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          role="switch"
          aria-checked={bot.is_active}
          aria-label={bot.is_active ? "Switch this bot off" : "Switch this bot on"}
          title={bot.is_active ? "Answering now" : "Not answering"}
          className="disabled:opacity-50 shrink-0"
        >
          <span
            className={`relative block w-12 h-7 rounded-full transition-colors ${
              bot.is_active ? "bg-[var(--accent)]" : "bg-[color-mix(in_oklab,var(--color-white)_15%,transparent)]"
            }`}
          >
            <span
              className={`absolute top-1 w-5 h-5 rounded-full transition-all ${
                bot.is_active ? "left-6 bg-[#0D110D]" : "left-1 bg-white shadow"
              }`}
            />
          </span>
        </button>
      </div>

      {/* What state it is in and where it answers — the two things that
          decide whether a message reaches it. */}
      <div className="flex flex-wrap items-center gap-2 mt-3 min-w-0">
        {needsSteps ? (
          <span className="px-2.5 py-1 rounded-full text-[12px] font-semibold bg-[#FDCA3E] text-[#16181B]">
            Needs steps
          </span>
        ) : bot.is_active ? (
          <span className="px-2.5 py-1 rounded-full text-[12px] font-semibold bg-[#0D110D] text-[#FFFFFF]">
            Live
          </span>
        ) : (
          <span className="px-2.5 py-1 rounded-full text-[12px] font-semibold bg-[color-mix(in_oklab,var(--color-white)_8%,transparent)] text-white/55">
            Draft
          </span>
        )}

        {numbers.length > 1 ? (
          <NumberPicker
            kind="chatbot"
            id={bot.id}
            value={bot.connection_id}
            options={numbers}
            compact
          />
        ) : (
          <span className="px-2.5 py-1 rounded-full text-[12px] font-medium bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-white/55 max-w-full truncate">
            {numbers[0]?.label ?? "Any number"}
          </span>
        )}

        {triggers.length > 0 && (
          <span className="flex flex-wrap gap-1 min-w-0">
            {triggers.slice(0, 3).map((word) => (
              <span
                key={word}
                className="font-mono text-[11.5px] px-2 py-0.5 rounded-full bg-[color-mix(in_oklab,var(--color-white)_6%,transparent)] text-white/50"
              >
                {word}
              </span>
            ))}
            {triggers.length > 3 && (
              <span className="text-[11.5px] text-white/35 self-center">
                +{triggers.length - 3}
              </span>
            )}
          </span>
        )}
      </div>

      {error && <div className="text-[12px] text-red-400 mt-2">{error}</div>}

      <div className="flex items-center gap-2 mt-3.5">
        <Link
          href={`/chatbot/${bot.id}`}
          className="flex-1 inline-flex items-center justify-center gap-2 rounded-full py-2.5 text-[14px] font-semibold bg-[#0D110D] text-[#FFFFFF] hover:opacity-90 transition-opacity"
        >
          <Pencil className="w-4 h-4" />
          Open builder
        </Link>
        <RowMenu bot={bot} />
      </div>
    </div>
  );
}

function RowMenu({ bot }: { bot: BotRow }) {
  const router = useRouter();
  const details = useDismissableDetails();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  const close = () => {
    details.current?.removeAttribute("open");
    setConfirming(false);
  };

  const [copied, setCopied] = useState(false);

  const exportBot = () => {
    // Round-trips through importFlow, so what comes out is what goes in.
    const payload = JSON.stringify(
      { name: bot.name, nodes: bot.nodes, edges: bot.edges },
      null,
      2
    );
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${bot.name.replace(/[^\w-]+/g, "-").toLowerCase() || "bot"}.json`;
    link.click();
    URL.revokeObjectURL(url);
    close();
  };

  const remove = () =>
    startTransition(async () => {
      const data = new FormData();
      data.set("id", bot.id);
      await deleteChatbotFlow(data);
      close();
      router.refresh();
    });

  return (
    <details ref={details} className="relative">
      {/* A round button, matched to the height of the one beside it.
          A bare 16px glyph next to a full-width pill reads as an
          afterthought rather than the other half of a pair. */}
      <summary
        className="list-none cursor-pointer w-10 h-10 grid place-items-center rounded-full border border-[var(--card-border)] bg-[var(--card-bg)] text-white/50 hover:text-[var(--color-white)] transition-colors"
        aria-label="More actions"
      >
        <MoreVertical className="w-4 h-4" />
      </summary>

      <div className="absolute right-0 top-full mt-1 z-40 w-52 rounded-xl border border-white/12 bg-[var(--surface-1)] shadow-2xl p-1">
        <Link
          href={`/chatbot/${bot.id}`}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-white/70 hover:text-white hover:bg-white/6 transition-colors"
        >
          <Workflow className="w-3.5 h-3.5" />
          Open builder
        </Link>

        <button
          type="button"
          onClick={exportBot}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-white/70 hover:text-white hover:bg-white/6 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Export as JSON
        </button>

        {/* Still reachable, just no longer occupying the widest column on
            a screen where it told nobody anything. Needed for the API. */}
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(bot.id);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-white/70 hover:text-white hover:bg-white/6 transition-colors"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-accent-ink" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          {copied ? "Copied" : "Copy bot ID"}
        </button>

        <div className="h-px bg-white/8 my-1" />

        {/* Deleting a bot cannot be undone, so the confirm lives here rather
            than in a window.confirm the browser may suppress. */}
        {confirming ? (
          <div className="px-2.5 py-2">
            <p className="text-[12px] text-white/50 mb-2 leading-relaxed">
              Delete “{bot.name}”? This cannot be undone.
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={remove}
                disabled={pending}
                className="flex-1 text-[12px] px-2 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 hover:bg-red-500/25 transition-colors disabled:opacity-50"
              >
                {pending ? "Deleting…" : "Delete"}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 text-[12px] px-2 py-1.5 rounded-lg border border-white/12 text-white/60 hover:bg-white/6 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-red-400/80 hover:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete bot
          </button>
        )}
      </div>
    </details>
  );
}
