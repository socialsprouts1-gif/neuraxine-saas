"use client";

import { useState, useTransition } from "react";
import NumberPicker, { type NumberOption } from "../numbers/NumberPicker";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Plus, Trash2 } from "lucide-react";
import { createAiAssistant, deleteAiAssistant } from "../portal-actions";
import { providerById } from "@/lib/ai-providers";
import BrandLogo from "@/components/ui/BrandLogo";
import Modal from "@/components/ui/Modal";

/** The colour behind each provider's mark, for the ones with no solid tile. */
const PROVIDER_BRAND: Record<string, string> = {
  anthropic: "#D97757",
  openai: "#10A37F",
  google: "#4285F4",
  custom: "#8B5CF6",
};

export interface AssistantRow {
  connection_id: string | null;
  id: string;
  name: string;
  role: string;
  provider: string;
  model: string;
  is_active: boolean;
}

export default function AssistantTable({
  assistants,
  numbers,
}: {
  assistants: AssistantRow[];
  numbers: NumberOption[];
}) {
  const [creating, setCreating] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setCreating(true)}
        className="btn-primary text-sm mb-5"
      >
        <Plus className="w-4 h-4" />
        Create AI Assistant
      </button>

      {/* Cards, not rows.
          An assistant is four facts — what it is called, what it is for,
          which model answers, and which number it sits on — and three of
          them were columns somebody had to scroll sideways to read. */}
      {assistants.length > 0 ? (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {assistants.map((assistant) => (
            <AssistantCard key={assistant.id} assistant={assistant} numbers={numbers} />
          ))}
        </div>
      ) : (
        <div className="glass-card px-5 py-12 text-center">
          <p className="text-sm text-white/50 max-w-sm mx-auto leading-relaxed">
            No AI assistants yet. Create one to answer anything your chatbots, FAQ entries and
            automations didn&apos;t match.
          </p>
        </div>
      )}

      {creating && <CreateDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function AssistantCard({
  assistant,
  numbers,
}: {
  assistant: AssistantRow;
  numbers: NumberOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  const remove = () =>
    startTransition(async () => {
      const data = new FormData();
      data.set("id", assistant.id);
      await deleteAiAssistant(data);
      router.refresh();
    });

  const live = assistant.is_active;

  return (
    <div
      // A live assistant is tinted, a paused one is not. It is the one
      // thing about this card that changes what happens to a customer,
      // so it is the one thing readable without reading.
      // Same reason as the bot cards: a grid cell is sized by its
      // content, so the number dropdown inside would otherwise stretch
      // the card rather than be held by it.
      className={`rounded-[1.5rem] border p-5 flex flex-col transition-colors min-w-0 overflow-hidden ${
        live
          ? "border-[color-mix(in_oklab,var(--accent)_40%,transparent)] bg-[color-mix(in_oklab,var(--accent)_7%,var(--card-bg))]"
          : "glass-card"
      }`}
    >
      <div className="flex items-start gap-3">
        {/* The mark, not just the name. A row that read "gpt-5-mini ·
            OpenAI" in grey looked like a setting; it is the thing
            actually answering your customers. */}
        <BrandLogo
          slug={assistant.provider}
          brand={PROVIDER_BRAND[assistant.provider] ?? "#8B5CF6"}
          size={40}
        />
        <div className="min-w-0 flex-1">
          <Link
            href={`/ai-assistant/${assistant.id}`}
            className="text-[15px] font-bold leading-snug hover:text-accent-ink transition-colors break-words"
          >
            {assistant.name}
          </Link>
          <p className="text-[12.5px] text-white/50 mt-0.5 truncate">
            {assistant.role || providerById(assistant.provider)?.name || assistant.provider}
          </p>
        </div>
        <span
          className={`shrink-0 px-2.5 py-1 rounded-full text-[11.5px] font-bold ${
            live
              ? "bg-[var(--accent)] text-[#0D110D]"
              : "bg-[color-mix(in_oklab,var(--color-white)_8%,transparent)] text-white/50"
          }`}
        >
          {live ? "Live" : "Paused"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mt-4">
        <span className="px-2.5 py-1 rounded-full bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-[11.5px] font-semibold text-white/60">
          {assistant.model}
        </span>
        <span className="px-2.5 py-1 rounded-full bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-[11.5px] font-semibold text-white/60">
          {providerById(assistant.provider)?.name ?? assistant.provider}
        </span>
      </div>

      {/* Only earns its space once the workspace has a choice to make. */}
      {numbers.length > 1 && (
        <div className="mt-4">
          <span className="block text-[11px] font-semibold text-white/40 mb-1.5">Answers on</span>
          <NumberPicker
            kind="assistant"
            id={assistant.id}
            value={assistant.connection_id}
            options={numbers}
            compact
          />
        </div>
      )}

      <div className="flex items-center gap-2 mt-auto pt-4">
        {confirming ? (
          <>
            <span className="text-[12px] text-white/55 flex-1 leading-snug">
              Delete this assistant?
            </span>
            <button
              type="button"
              onClick={remove}
              disabled={pending}
              className="text-[12px] font-semibold px-3 py-2 rounded-full bg-[#F87171]/15 border border-[#F87171]/30 text-[#F87171] hover:bg-[#F87171]/25 transition-colors disabled:opacity-50"
            >
              {pending ? "Deleting…" : "Delete"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="text-[12px] font-semibold px-3 py-2 rounded-full border border-white/12 text-white/60 hover:bg-white/6 transition-colors"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <Link
              href={`/ai-assistant/${assistant.id}`}
              className="btn-primary !bg-[#0D110D] !text-[#FFFFFF] flex-1 justify-center text-[13px] font-semibold"
            >
              Open
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              aria-label={`Delete ${assistant.name}`}
              className="w-9 h-9 rounded-full grid place-items-center border border-white/12 text-white/45 hover:text-[#F87171] hover:border-[#F87171]/40 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Name only. Everything else — provider, key, prompt, knowledge — is edited
 * on the next screen, where there is room to explain what each one does.
 */
function CreateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const create = () => {
    if (!name.trim()) return;
    setError(null);
    const data = new FormData();
    data.set("name", name);
    startTransition(async () => {
      const result = await createAiAssistant(data);
      if (!result.ok || !result.id) {
        setError(result.error ?? "Could not create the assistant.");
        return;
      }
      router.push(`/ai-assistant/${result.id}`);
    });
  };

  return (
    /* The shared dialog rather than another hand-rolled `fixed inset-0`.
       That shape has bitten this codebase before — it has no Escape key,
       it does not lock the page behind it, and it is laid out against
       the nearest ancestor with a backdrop-filter rather than against
       the window, which is how a dialog ends up clipped inside a card.
       One implementation means one place where that is right. */
    <Modal
      open
      onClose={onClose}
      title="Create AI assistant"
      description="Give it a name. The provider, the key, the instructions and its knowledge are all on the next screen, where there is room to explain what each one does."
      size="sm"
      dismissable={!pending}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="btn-quiet text-sm disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={create}
            disabled={pending || !name.trim()}
            className="btn-primary text-sm disabled:opacity-50"
          >
            {pending && <Loader2 className="w-4 h-4 animate-spin" />}
            {pending ? "Creating…" : "Create"}
          </button>
        </>
      }
    >
      <label className="block">
        <span className="block text-xs font-medium text-white/70 mb-1.5">Assistant name</span>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") create();
          }}
          autoFocus
          disabled={pending}
          placeholder="Support Sam"
          className="w-full bg-white/5 border border-white/12 rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all disabled:opacity-60"
        />
      </label>

      {error && (
        <p className="text-sm text-red-400 mt-3" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
