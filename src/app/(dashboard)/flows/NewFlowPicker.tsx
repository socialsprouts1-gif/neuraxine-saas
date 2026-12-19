"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { TRIGGERS, TRIGGER_GROUPS, triggerDef } from "@/lib/workflows/catalog";
import { RECIPES } from "@/lib/workflows/recipes";
import { createFlow } from "./actions";
import { Glyph, TRIGGER_COLOURS, TRIGGER_ICONS } from "./flow-look";

// The ready-made flows and the triggers to start from.
//
// A press makes the flow and opens it. The card pressed says so at once
// and every other card is locked until the builder opens: without that,
// a slow connection looked like nothing had happened, and each extra
// press made another copy of the same flow.

export default function NewFlowPicker() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const start = (key: string, input: { recipe?: string; trigger?: string }) => {
    if (busy) return;
    setBusy(key);
    setProblem(null);
    startTransition(async () => {
      const result = await createFlow(input);
      if (!result.ok) {
        setProblem(result.error);
        setBusy(null);
        return;
      }
      // Kept busy through the navigation: the builder's loading screen
      // takes over from here, and the cards must not be pressable again.
      router.push(`/flows/${result.id}`);
    });
  };

  const cardClass = (key: string) =>
    `glass-card relative w-full h-full text-left p-4 transition-colors disabled:cursor-wait ${
      busy === key
        ? "border-[color-mix(in_oklab,var(--accent)_60%,transparent)]"
        : busy
          ? "opacity-50"
          : "hover:border-[color-mix(in_oklab,var(--accent)_45%,transparent)]"
    }`;

  return (
    <section id="new" className="scroll-mt-6">
      <h2 className="text-[17px] font-bold mb-1">Start a new flow</h2>
      <p className="text-[13px] text-white/50 mb-4">
        Pick a ready-made flow and change the details, or start from what should set it off.
      </p>

      {problem && (
        <div className="mb-4 rounded-2xl border border-[#F87171]/30 bg-[#F87171]/8 p-3.5 text-[13px] text-[#F87171]">
          {problem}
        </div>
      )}

      <p className="text-[11.5px] font-bold uppercase tracking-widest text-white/40 mb-2">Ready-made</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 mb-6">
        {RECIPES.map((entry) => {
          const trigger = triggerDef(entry.trigger)!;
          const key = `recipe:${entry.id}`;
          return (
            <button
              key={entry.id}
              type="button"
              disabled={Boolean(busy)}
              onClick={() => start(key, { recipe: entry.id })}
              className={`${cardClass(key)} flex flex-col gap-2.5`}
            >
              <Glyph icon={TRIGGER_ICONS[entry.trigger]} colour={TRIGGER_COLOURS[trigger.group]} />
              <span className="text-[14px] font-bold leading-snug">{entry.name}</span>
              <span className="text-[12.5px] text-white/50 leading-relaxed">{entry.description}</span>
              <span className="mt-auto inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent-ink">
                {busy === key ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Creating…
                  </>
                ) : (
                  <>
                    Use this <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {TRIGGER_GROUPS.map((group) => (
        <div key={group} className="mb-5">
          <p className="text-[11.5px] font-bold uppercase tracking-widest text-white/40 mb-2">
            From scratch · {group}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {TRIGGERS.filter((trigger) => trigger.group === group).map((trigger) => {
              const key = `trigger:${trigger.type}`;
              return (
                <button
                  key={trigger.type}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => start(key, { trigger: trigger.type })}
                  className={`${cardClass(key)} flex items-start gap-3`}
                >
                  <Glyph icon={TRIGGER_ICONS[trigger.type]} colour={TRIGGER_COLOURS[group]} />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-bold leading-snug">{trigger.label}</span>
                    <span className="block text-[12.5px] text-white/50 leading-relaxed mt-0.5">
                      {busy === key ? (
                        <span className="inline-flex items-center gap-1.5 text-accent-ink font-semibold">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Creating…
                        </span>
                      ) : (
                        trigger.description
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
