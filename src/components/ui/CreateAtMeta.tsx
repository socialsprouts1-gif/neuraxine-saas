"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";

// The way through, when Meta will not let the app do it.
//
// Creating a template or a form through the API needs the number's token
// to manage the WhatsApp Business Account it sits on. Plenty of accounts
// are set up so that it does not — a System User that was never given
// the asset, a number that belongs to another business, Meta's own test
// number. None of that is fixable from this product, and the error
// message that explained it was a paragraph about Business Settings
// shown to somebody who runs a salon.
//
// So this is shown instead of the error: a link that opens the right
// page of the right account, the exact fields to paste, and the one
// button that brings the result back. It takes about a minute and it
// always works, which is more than can be said for the error.

export interface HandoverField {
  label: string;
  value: string;
  hint?: string;
}

export default function CreateAtMeta({
  what,
  url,
  fields,
  onSynced,
  syncing,
  note,
}: {
  /** "template" or "form" — what they are going to create over there. */
  what: string;
  /** The deep link to the right page of the right account. */
  url: string;
  /** The values to copy, in the order Meta's own form asks for them. */
  fields: HandoverField[];
  /** Pulls it back once they have made it. */
  onSynced?: () => void;
  syncing?: boolean;
  /** What came back from the last sync, if anything. */
  note?: string | null;
}) {
  return (
    <div className="rounded-[1.5rem] border border-white/12 bg-[var(--card-bg)] p-5">
      <h4 className="text-[15px] font-bold">Create this {what} in WhatsApp Manager</h4>
      <p className="text-[13px] text-white/55 leading-relaxed mt-1.5">
        Your WhatsApp account does not allow {what}s to be created from here, so Meta has to make
        this one. It takes about a minute and everything you need is below.
      </p>

      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="btn-primary text-[13px] font-semibold mt-4 inline-flex"
      >
        <ExternalLink className="w-4 h-4" />
        Open WhatsApp Manager
      </a>

      <ol className="text-[13px] text-white/55 mt-4 space-y-1.5 leading-relaxed list-decimal pl-5">
        <li>Press the button above — it opens the right account.</li>
        <li>Create a new {what} and copy each value below into it.</li>
        <li>Wait for Meta to approve it. Usually minutes.</li>
        <li>Come back and press Sync — it will appear here.</li>
      </ol>

      <div className="mt-4 space-y-2">
        {fields.map((field) => (
          <CopyRow key={field.label} field={field} />
        ))}
      </div>

      {onSynced && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onSynced}
            disabled={syncing}
            className="btn-secondary text-[13px] font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Checking…" : "I have created it — Sync"}
          </button>
          {note && <span className="text-[12.5px] text-white/50">{note}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * One value, with a button that puts it on the clipboard.
 *
 * Copy rather than select-and-drag: the body of a template runs to
 * several lines with {{1}} in it, and a value retyped by hand is a
 * template that reads almost right and gets refused for a placeholder
 * somebody turned into {{ 1 }}.
 */
export function CopyRow({ field }: { field: HandoverField }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Refused in some browsers and over plain HTTP. The value is on
      // screen either way, which is what matters.
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-[color-mix(in_oklab,var(--color-white)_4%,transparent)] p-3">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-white/40 mt-0.5">
          {field.label}
        </span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-white/15 text-[11.5px] font-semibold text-white/60 hover:text-[var(--color-white)] hover:border-white/30 transition-colors shrink-0"
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <p className="text-[13px] text-white/80 mt-1.5 whitespace-pre-wrap break-words font-mono leading-relaxed">
        {field.value}
      </p>

      {field.hint && <p className="text-[11.5px] text-white/35 mt-1.5">{field.hint}</p>}
    </div>
  );
}
