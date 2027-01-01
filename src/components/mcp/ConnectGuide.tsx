"use client";

import { useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import BrandLogo from "@/components/ui/BrandLogo";
import { claudeCodeCommand, claudeCodeSteps, claudeSteps } from "@/lib/mcp/connect";

// The two ways in, side by side: the settings dialog most people use, and
// the one command for anybody living in a terminal. Written from the same
// module the panel reads, so the steps cannot drift apart.

const TABS = ["Claude", "Claude Code"] as const;
type Tab = (typeof TABS)[number];

export default function ConnectGuide({ mcpUrl }: { mcpUrl: string }) {
  const [tab, setTab] = useState<Tab>("Claude");
  const steps = tab === "Claude" ? claudeSteps(mcpUrl) : claudeCodeSteps(mcpUrl);

  return (
    <div>
      <div className="inline-flex gap-1 p-1 rounded-xl bg-white/5 border border-white/10 mb-6">
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setTab(option)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              tab === option ? "bg-accent text-[#050508]" : "text-white/55 hover:text-white/85"
            }`}
          >
            {option === "Claude" ? (
              <BrandLogo slug="claude" brand="#D97757" size={18} />
            ) : (
              <Terminal className="w-4 h-4" />
            )}
            {option}
          </button>
        ))}
      </div>

      <ol className="space-y-4 mb-6">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-start gap-3.5">
            <span className="w-6 h-6 rounded-full bg-accent/15 text-accent-ink text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
              {index + 1}
            </span>
            <div className="min-w-0">
              <div className="font-semibold text-[15px]">{step.title}</div>
              <p className="text-sm text-white/55 leading-relaxed mt-0.5 break-words">
                {step.detail}
              </p>
            </div>
          </li>
        ))}
      </ol>

      {tab === "Claude Code" && <CopyBlock value={claudeCodeCommand(mcpUrl)} />}
    </div>
  );
}

function CopyBlock({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The command is on screen, which is what matters.
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-[var(--surface-1)] p-3.5">
      <div className="flex items-start justify-between gap-3">
        <code className="text-[12.5px] text-white/75 font-mono break-all leading-relaxed">
          {value}
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy the command"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-white/15 text-[11.5px] font-semibold text-white/60 hover:text-[var(--color-white)] hover:border-white/30 transition-colors shrink-0"
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}
