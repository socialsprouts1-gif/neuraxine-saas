"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Phone } from "lucide-react";
import { setAutomationNumber, type Pinnable } from "./number-actions";

export interface NumberOption {
  id: string;
  label: string;
  /**
   * The active chatbot already running on this number, if any.
   *
   * Shown rather than hidden. An option that quietly disappears raises
   * "where did my number go"; one that says "used by Support bot" says
   * what to switch off, which is the actual next step.
   */
  takenBy?: string | null;
}

/**
 * "Which number does this run on?"
 *
 * Hidden entirely when the workspace has one number — a picker with a
 * single option is a question with one answer, and the screens this sits
 * on are meant to stay quiet.
 */
export default function NumberPicker({
  kind,
  id,
  value,
  options,
  compact = false,
  anyTakenBy = null,
}: {
  kind: Pinnable;
  id: string;
  value: string | null;
  options: NumberOption[];
  compact?: boolean;
  /** Who already holds "Any number", where that can be held (assistants). */
  anyTakenBy?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  if (options.length < 2) return null;

  return (
    // min-w-0 and max-w-full, because a <select> sizes itself to its
    // longest option. On a card the longest option is a full number
    // label — "+91 82379 82569 · Touch and Glow" — so the control came
    // out wider than the card holding it and hung over the edge.
    <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
      {!compact && <Phone className="w-3.5 h-3.5 text-white/35 shrink-0" />}
      <select
        value={value ?? ""}
        disabled={pending}
        aria-label="WhatsApp number"
        onChange={(event) =>
          startTransition(async () => {
            const result = await setAutomationNumber(kind, id, event.target.value || null);
            setProblem(result.ok ? null : (result.error ?? "Could not set the number."));
            router.refresh();
          })
        }
        className={`bg-white/5 border border-white/12 rounded-lg text-white focus:outline-none focus:border-accent/50 min-w-0 max-w-full truncate ${
          compact ? "px-2 py-1 text-[12px] max-w-[11rem]" : "px-2.5 py-1.5 text-xs max-w-[16rem]"
        }`}
      >
        <option
          value=""
          disabled={Boolean(anyTakenBy) && value !== null}
          className="bg-[var(--surface-3)]"
        >
          {anyTakenBy && value !== null ? `Any number — used by ${anyTakenBy}` : "Any number"}
        </option>
        {options.map((option) => {
          // Taken by somebody else, not by this one: a bot already on its
          // own number must still show that number as its selection.
          const blocked = Boolean(option.takenBy) && option.id !== value;
          return (
            <option
              key={option.id}
              value={option.id}
              disabled={blocked}
              className="bg-[var(--surface-3)]"
            >
              {blocked ? `${option.label} — used by ${option.takenBy}` : option.label}
            </option>
          );
        })}
      </select>
      {pending && <Loader2 className="w-3 h-3 animate-spin text-white/40" />}
      {problem && <span className="text-[12px] text-[#F87171]">{problem}</span>}
    </span>
  );
}
