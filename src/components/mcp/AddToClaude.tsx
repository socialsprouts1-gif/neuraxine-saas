"use client";

import { useState } from "react";
import { Check, ExternalLink } from "lucide-react";
import BrandLogo from "@/components/ui/BrandLogo";
import { CLAUDE_CONNECTORS_URL } from "@/lib/mcp/connect";

// The one button this whole page exists for.
//
// It cannot do the adding itself — Claude has no link that takes a server
// address and fills the dialog in, so the person still pastes it. What it
// can do is make sure the address is already on their clipboard by the
// time Claude's settings page opens, which turns four steps into two.
//
// The address is on screen as well, because a clipboard write is refused
// in some browsers and silently empty in others, and a button that
// promises a copy that did not happen is worse than no button.

export default function AddToClaude({
  mcpUrl,
  className = "",
}: {
  mcpUrl: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const connect = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 6000);
    } catch {
      // Refused, or not available over plain HTTP. The address is printed
      // below the button either way.
    }
    window.open(CLAUDE_CONNECTORS_URL, "_blank", "noopener,noreferrer");
  };

  return (
    <div className={className}>
      <button
        type="button"
        onClick={connect}
        className="btn-primary text-base py-3.5 px-6 gap-3"
      >
        <BrandLogo slug="claude" brand="#D97757" size={26} />
        Add Neura Chat to Claude
        <ExternalLink className="w-4 h-4 opacity-60" />
      </button>

      <p
        className="text-sm mt-3 min-h-[20px] flex items-center gap-1.5"
        role="status"
        aria-live="polite"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-accent-ink" />
            <span className="text-accent-ink font-medium">Address copied</span>
            <span className="text-white/45">— paste it into Claude and press Continue.</span>
          </>
        ) : (
          <span className="text-white/45">Opens Claude&apos;s connector settings in a new tab.</span>
        )}
      </p>
    </div>
  );
}
