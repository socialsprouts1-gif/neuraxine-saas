"use client";

import { useState, useTransition } from "react";
import { LayoutGrid, Loader2, Wand2 } from "lucide-react";
import { INDUSTRIES, libraryFor, libraryToSpec, type IndustryKey } from "@/lib/template-library";
import { fillVariables, type TemplateSpec } from "@/lib/template-spec";
import { writeTemplateDraft } from "./writer-actions";

const LANGUAGE_OPTIONS = [
  ["en_US", "English"],
  ["hi", "Hindi"],
  ["mr", "Marathi"],
  ["gu", "Gujarati"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["bn", "Bengali"],
] as const;

const CATEGORY_LABEL: Record<string, string> = {
  UTILITY: "Utility",
  MARKETING: "Marketing",
};

/**
 * The two quick ways in: pick a ready-made template, or describe the
 * message and let the AI write it. Either one fills the builder below; a
 * person still reads it and presses Submit.
 */
export default function TemplateStarter({
  onUse,
  language,
}: {
  onUse: (spec: TemplateSpec, note: string) => void;
  /** The builder's current language, the writer's default. */
  language: string;
}) {
  const [tab, setTab] = useState<"library" | "ai">("library");

  return (
    <div className="mb-6 rounded-2xl border border-accent/20 bg-accent/[0.04] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <div className="text-sm font-semibold">Start faster</div>
          <p className="text-[12px] text-white/45 mt-0.5">
            Pick a ready-made template or describe your message. You can change anything before
            submitting.
          </p>
        </div>
        <div className="flex gap-1 p-1 rounded-full bg-white/6 border border-white/10">
          <TabButton active={tab === "library"} onClick={() => setTab("library")}>
            <LayoutGrid className="w-3.5 h-3.5" />
            Ready-made
          </TabButton>
          <TabButton active={tab === "ai"} onClick={() => setTab("ai")}>
            <Wand2 className="w-3.5 h-3.5" />
            Write with AI
          </TabButton>
        </div>
      </div>

      {tab === "library" ? <Library onUse={onUse} /> : <Writer onUse={onUse} language={language} />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] font-medium transition-colors ${
        active ? "bg-[var(--accent)] text-[#0D110D]" : "text-white/55 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function Library({ onUse }: { onUse: (spec: TemplateSpec, note: string) => void }) {
  const [industry, setIndustry] = useState<IndustryKey>("retail");
  const items = libraryFor(industry);

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {INDUSTRIES.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setIndustry(option.key)}
            className={`px-2.5 py-1 rounded-full text-[12px] border transition-colors ${
              industry === option.key
                ? "border-accent/50 bg-accent/12 text-accent-ink"
                : "border-white/10 text-white/55 hover:border-white/25"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="grid sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
        {items.map((item) => (
          <div
            key={`${item.name}-${item.language}`}
            className="rounded-xl border border-white/10 bg-white/[0.03] p-3 flex flex-col"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-[13.5px] font-semibold leading-snug">{item.title}</div>
              <span
                className={`shrink-0 text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${
                  item.category === "UTILITY"
                    ? "bg-accent/12 text-accent-ink"
                    : "bg-[#3B7FD4]/15 text-[#7FB0EE]"
                }`}
              >
                {CATEGORY_LABEL[item.category]}
              </span>
            </div>
            <div className="text-[11.5px] text-white/40 mt-0.5">{item.use}</div>
            <p className="text-[12.5px] text-white/70 mt-2 leading-relaxed line-clamp-4 flex-1">
              {fillVariables(item.body, item.samples)}
            </p>
            <button
              type="button"
              onClick={() =>
                onUse(
                  libraryToSpec(item),
                  `\u201c${item.title}\u201d is filled in below. Change the wording if you like, then submit.`,
                )
              }
              className="mt-2.5 self-start text-[12.5px] font-semibold text-accent-ink hover:underline"
            >
              Use this
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function Writer({
  onUse,
  language: initialLanguage,
}: {
  onUse: (spec: TemplateSpec, note: string) => void;
  language: string;
}) {
  const [idea, setIdea] = useState("");
  const [category, setCategory] = useState("auto");
  const [language, setLanguage] = useState(
    LANGUAGE_OPTIONS.some(([code]) => code === initialLanguage) ? initialLanguage : "en_US",
  );
  const [industry, setIndustry] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const write = () => {
    setError(null);
    startTransition(async () => {
      const result = await writeTemplateDraft({
        idea,
        category,
        language,
        industry: INDUSTRIES.find((option) => option.key === industry)?.label,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onUse(
        result.spec,
        result.notes.length === 0
          ? "The AI's draft is filled in below and passes Meta's rules. Read it through, then submit."
          : "The AI's draft is filled in below. Check the points under the preview before submitting.",
      );
    });
  };

  return (
    <div className="space-y-3">
      <textarea
        value={idea}
        onChange={(event) => setIdea(event.target.value)}
        rows={3}
        maxLength={600}
        placeholder="e.g. Remind customers that their car service is due next week and ask them to pick a time"
        className="w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50"
      />
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          aria-label="Category"
          className="bg-white/5 border border-white/12 rounded-lg px-3 py-1.5 text-[13px] focus:outline-none focus:border-accent/50"
        >
          <option value="auto" className="bg-[var(--surface-3)]">
            Let the AI choose the category
          </option>
          <option value="UTILITY" className="bg-[var(--surface-3)]">
            Utility (updates, reminders)
          </option>
          <option value="MARKETING" className="bg-[var(--surface-3)]">
            Marketing (offers, promotions)
          </option>
        </select>
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          aria-label="Language"
          className="bg-white/5 border border-white/12 rounded-lg px-3 py-1.5 text-[13px] focus:outline-none focus:border-accent/50"
        >
          {LANGUAGE_OPTIONS.map(([code, label]) => (
            <option key={code} value={code} className="bg-[var(--surface-3)]">
              {label}
            </option>
          ))}
        </select>
        <select
          value={industry}
          onChange={(event) => setIndustry(event.target.value)}
          aria-label="Type of business"
          className="bg-white/5 border border-white/12 rounded-lg px-3 py-1.5 text-[13px] focus:outline-none focus:border-accent/50"
        >
          <option value="" className="bg-[var(--surface-3)]">
            Type of business (optional)
          </option>
          {INDUSTRIES.map((option) => (
            <option key={option.key} value={option.key} className="bg-[var(--surface-3)]">
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={write}
          disabled={pending || idea.trim().length < 8}
          className="btn-primary text-sm ml-auto disabled:opacity-40"
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          {pending ? "Writing…" : "Write it"}
        </button>
      </div>
      {error && (
        <p className="text-xs text-red-400 leading-relaxed" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
