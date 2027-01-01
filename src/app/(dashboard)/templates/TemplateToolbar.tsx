"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ExternalLink, Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { removeTemplate, syncTemplates } from "@/app/(dashboard)/campaign-actions";
import TemplateBuilder, { type ExistingTemplate, type TemplateTarget } from "./TemplateBuilder";

/** A WhatsApp Business Account templates can be made on, and its page in WhatsApp Manager. */
export interface TemplateAccount {
  wabaId: string;
  label: string;
  url: string;
}

/**
 * Templates are made here: the builder, with ready-made templates, the AI
 * writer and a live check of Meta's rules. WhatsApp Manager stays one
 * click away for the accounts where Meta will only take a template made
 * there — and the builder itself offers it, with the text ready to copy,
 * when Meta refuses an account.
 *
 * Sync exists because approval is asynchronous and Meta never calls back —
 * without it a template stays "pending" on screen hours after it went live.
 */
export function TemplateToolbar({
  accounts = [],
  numbers = [],
  existing = [],
}: {
  accounts?: TemplateAccount[];
  numbers?: TemplateTarget[];
  existing?: ExistingTemplate[];
}) {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [choosing, setChoosing] = useState(false);
  const [building, setBuilding] = useState(false);

  const sync = () =>
    startTransition(async () => {
      const result = await syncTemplates();
      setNote(result.ok ? (result.message ?? "Synced.") : (result.error ?? "Sync failed."));
      router.refresh();
    });

  const opened = () => {
    setChoosing(false);
    setNote("Made it in WhatsApp Manager? Press Sync with Meta to bring it here.");
  };

  const managerFallback =
    accounts[0]?.url ?? "https://business.facebook.com/latest/whatsapp_manager/message_templates";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {note && <span className="text-xs text-white/50 mr-1 max-w-xs">{note}</span>}
      <button type="button" onClick={sync} disabled={pending} className="btn-secondary text-sm">
        {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        Sync with Meta
      </button>

      {accounts.length > 1 ? (
        <div className="relative">
          <button
            type="button"
            onClick={() => setChoosing((open) => !open)}
            className="btn-secondary text-sm"
          >
            WhatsApp Manager
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {choosing && (
            <div className="absolute right-0 top-full mt-2 z-20 w-72 rounded-2xl border border-white/12 bg-[var(--surface-1)] p-2 shadow-2xl">
              <p className="px-2.5 pt-1 pb-2 text-[12px] text-white/45">
                Which WhatsApp account? It opens in Meta&apos;s WhatsApp Manager.
              </p>
              {accounts.map((account) => (
                <a
                  key={account.wabaId}
                  href={account.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={opened}
                  className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-sm hover:bg-white/6"
                >
                  <span className="truncate">{account.label}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-white/40" />
                </a>
              ))}
            </div>
          )}
        </div>
      ) : (
        <a
          href={managerFallback}
          target="_blank"
          rel="noopener noreferrer"
          onClick={opened}
          className="btn-secondary text-sm"
        >
          WhatsApp Manager
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}

      <button type="button" onClick={() => setBuilding(true)} className="btn-primary text-sm">
        <Plus className="w-4 h-4" />
        Create template
      </button>

      {building && (
        <TemplateBuilder
          onClose={() => setBuilding(false)}
          numbers={numbers}
          existing={existing}
        />
      )}
    </div>
  );
}

/**
 * Deleting removes the template at Meta too, so it is confirmed rather than
 * one click — the name cannot be reused for 30 days afterwards.
 */
export function DeleteTemplateButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const data = new FormData();
              data.set("id", id);
              await removeTemplate(data);
              router.refresh();
            })
          }
          className="text-[12px] px-2 py-1 rounded-lg bg-[#F87171]/12 text-[#F87171] border border-[#F87171]/25"
        >
          {pending ? "Deleting…" : "Delete"}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="text-[12px] px-2 py-1 rounded-lg text-white/45 hover:text-white"
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      aria-label={`Delete ${name}`}
      className="w-9 h-9 rounded-full grid place-items-center border border-white/12 text-white/45 hover:text-[#F87171] hover:border-[#F87171]/40 transition-colors"
    >
      <Trash2 className="w-3.5 h-3.5" />
    </button>
  );
}


/**
 * Opens a template in WhatsApp Manager, where Meta lets it be edited.
 *
 * Rendered twice per card — around the name, because that is what people
 * try to click, and as a pencil in the footer, because a name that opens
 * something is not discoverable on its own.
 */
export function EditTemplateButton({
  name,
  url,
  variant,
}: {
  name: string;
  url: string;
  variant: "title" | "icon";
}) {
  return variant === "title" ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="text-left block w-full group"
      title={`Open ${name} in WhatsApp Manager`}
    >
      <span className="text-[15px] font-bold break-words group-hover:text-accent-ink transition-colors">
        {name}
      </span>
    </a>
  ) : (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Edit ${name} in WhatsApp Manager`}
      title="Edit in WhatsApp Manager"
      className="w-9 h-9 rounded-full grid place-items-center border border-white/12 text-white/45 hover:text-accent-ink hover:border-accent/40 transition-colors"
    >
      <Pencil className="w-3.5 h-3.5" />
    </a>
  );
}
