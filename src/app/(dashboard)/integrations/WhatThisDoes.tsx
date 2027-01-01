"use client";

import { ArrowRight, Check, Info, Lightbulb, ShieldCheck } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/primitives";
import {
  CAPABILITY_DATA,
  CAPABILITY_LABEL,
  type IntegrationCapability,
  type IntegrationValue,
} from "@/lib/integrations";

// What a card opens on: the answer to "why would I connect this".
//
// Manage used to open the credential form, which answers a question nobody
// had asked yet. Somebody looking at thirty connectors wants to know what
// each one would do for their business before they go hunting for an API
// key — so that comes first, and the form is one click further on.

const CAPABILITY_TONE: Record<IntegrationCapability, Tone> = {
  live: "green",
  sync: "green",
  import: "green",
  payments: "green",
  lookup: "green",
  via_webhook: "blue",
  credentials: "amber",
};

export default function WhatThisDoes({
  value,
  capability,
  category,
  connected,
  prerequisite,
  note,
  /** Rendered under everything else: the connect button, or the panel. */
  children,
}: {
  value: IntegrationValue;
  capability: IntegrationCapability;
  category: string;
  connected: boolean;
  prerequisite?: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-5">
        <Badge tone={CAPABILITY_TONE[capability]}>{CAPABILITY_LABEL[capability]}</Badge>
        <Badge tone="grey">{category}</Badge>
        {connected && <Badge tone="green">Connected</Badge>}
      </div>

      <Block
        title={connected ? "What this is doing for you" : "What connecting this does for you"}
      >
        <ul className="space-y-2.5">
          {value.outcomes.map((line) => (
            <li key={line} className="flex items-start gap-2.5">
              <Check className="w-4 h-4 text-accent-ink flex-shrink-0 mt-0.5" />
              <span className="text-sm text-white/70 leading-relaxed">{line}</span>
            </li>
          ))}
        </ul>
      </Block>

      <Block title="What it helps you do">
        <ul className="space-y-2.5">
          {value.unlocks.map((line) => (
            <li key={line} className="flex items-start gap-2.5">
              <ArrowRight className="w-4 h-4 text-white/40 flex-shrink-0 mt-0.5" />
              <span className="text-sm text-white/70 leading-relaxed">{line}</span>
            </li>
          ))}
        </ul>
      </Block>

      <div className="flex items-start gap-2.5 pl-3 border-l-2 border-accent/40 mb-6">
        <Lightbulb className="w-4 h-4 text-[#FACC15] flex-shrink-0 mt-0.5" />
        <p className="text-sm text-white/60 leading-relaxed">{value.example}</p>
      </div>

      {prerequisite && !connected && (
        <Block title="What you need first">
          <p className="text-sm text-white/60 leading-relaxed">{prerequisite}</p>
        </Block>
      )}

      {note && (
        <div className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/4 p-4 mb-5">
          <Info className="w-4 h-4 text-white/40 flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-xs font-semibold text-white/70 mb-1">Worth knowing</div>
            <p className="text-sm text-white/55 leading-relaxed">{note}</p>
          </div>
        </div>
      )}

      <div className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/4 p-4 mb-5">
        <ShieldCheck className="w-4 h-4 text-accent-ink flex-shrink-0 mt-0.5" />
        <div>
          <div className="text-xs font-semibold text-white/70 mb-1">What leaves your workspace</div>
          <p className="text-sm text-white/55 leading-relaxed">{CAPABILITY_DATA[capability]}</p>
        </div>
      </div>

      {children}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-white/40 mb-3">{title}</h4>
      {children}
    </div>
  );
}
