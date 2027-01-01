"use client";

import { useState, useTransition } from "react";
import { ChevronDown, Loader2, MessageCircleQuestion, Plus, SendHorizontal, X } from "lucide-react";
import { STARTER_LIMITS, SUGGESTED_STARTERS } from "@/lib/conversation-starters";
import { loadStarters, saveStarters } from "./number-actions";

/**
 * The questions a customer can tap the first time they open a chat with
 * this number, edited here and shown as WhatsApp will show them.
 */
export default function ConversationStarters({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [starters, setStarters] = useState<string[]>([]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, startLoading] = useTransition();
  const [saving, startSaving] = useTransition();

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !loaded) {
      startLoading(async () => {
        const result = await loadStarters(id);
        setLoaded(true);
        if (result.ok) setStarters(result.starters ?? []);
        else setNote({ ok: false, text: result.error ?? "Couldn't read the questions." });
      });
    }
  };

  const filled = starters.filter((text) => text.trim() !== "");
  const canAdd = starters.length < STARTER_LIMITS.max;
  const unused = SUGGESTED_STARTERS.filter(
    (suggestion) =>
      !starters.some((text) => text.trim().toLowerCase() === suggestion.toLowerCase()),
  );

  const update = (index: number, value: string) =>
    setStarters((list) => list.map((text, at) => (at === index ? value : text)));
  const remove = (index: number) => setStarters((list) => list.filter((_, at) => at !== index));
  const add = (value = "") =>
    setStarters((list) => (list.length < STARTER_LIMITS.max ? [...list, value] : list));

  const save = () => {
    setNote(null);
    startSaving(async () => {
      const result = await saveStarters(id, starters);
      if (result.ok) {
        setStarters(result.starters ?? []);
        setNote({ ok: true, text: result.message ?? "Saved." });
      } else {
        setNote({ ok: false, text: result.error ?? "Couldn't save." });
      }
    });
  };

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full flex items-center gap-3 text-left"
      >
        <MessageCircleQuestion className="w-4 h-4 text-accent-ink shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block text-[13.5px] font-semibold">Questions customers can tap</span>
          <span className="block text-[12px] text-white/45">
            Shown when someone opens a chat with this number for the first time.
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-white/45 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="mt-3 border-t border-white/8 pt-3">
          {loading ? (
            <p className="flex items-center gap-2 text-[13px] text-white/50">
              <Loader2 className="w-4 h-4 animate-spin" /> Reading what WhatsApp has now…
            </p>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
              <div>
                <ul className="space-y-2">
                  {starters.map((text, index) => (
                    <li key={index} className="flex items-center gap-2">
                      <div className="relative flex-1 min-w-0">
                        <input
                          value={text}
                          onChange={(event) => update(index, event.target.value)}
                          maxLength={STARTER_LIMITS.length}
                          placeholder="e.g. What are your prices?"
                          className="w-full bg-white/5 border border-white/12 rounded-xl pl-3.5 pr-14 py-2.5 text-[13.5px] text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all"
                          aria-label={`Question ${index + 1}`}
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-white/35 tabular-nums">
                          {text.length}/{STARTER_LIMITS.length}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => remove(index)}
                        aria-label={`Remove question ${index + 1}`}
                        className="p-2 rounded-lg text-white/40 hover:text-white hover:bg-white/8"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>

                {canAdd && (
                  <button
                    type="button"
                    onClick={() => add()}
                    className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-accent-ink hover:underline"
                  >
                    <Plus className="w-4 h-4" /> Add a question
                  </button>
                )}

                {canAdd && unused.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[12px] text-white/45 mb-1.5">Or pick one:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {unused.slice(0, 6).map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => add(suggestion)}
                          className="px-2.5 py-1 rounded-full border border-white/12 text-[12px] text-white/70 hover:border-accent/40 hover:text-white"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={save}
                    disabled={saving}
                    className="btn-primary text-sm"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {saving
                      ? "Saving…"
                      : filled.length === 0
                        ? "Save (no questions)"
                        : "Save questions"}
                  </button>
                  {note && (
                    <span
                      role="status"
                      className={`text-[12.5px] ${note.ok ? "text-accent-ink" : "text-[#F87171]"}`}
                    >
                      {note.text}
                    </span>
                  )}
                </div>
                <p className="mt-3 text-[12px] text-white/40 leading-relaxed">
                  Tapping a question sends it as a normal message, so your chatbot or AI assistant
                  answers it like any other. WhatsApp shows them only in a chat that has no messages
                  yet, and they can take a few minutes to appear. Your website&apos;s WhatsApp
                  button shows the same questions to every visitor.
                </p>
              </div>

              {/* As WhatsApp draws them: full-width rows with a send arrow. */}
              <div className="rounded-2xl bg-[#0B141A] p-3 self-start" aria-hidden="true">
                <p className="text-center text-[11px] text-white/40 mb-2">Preview</p>
                {filled.length === 0 ? (
                  <p className="text-center text-[12px] text-white/35 py-6">No questions yet</p>
                ) : (
                  <div className="space-y-1.5">
                    {filled.map((text, index) => (
                      <div
                        key={index}
                        className="flex items-center gap-2 rounded-xl bg-[#202C33] px-3 py-2.5"
                      >
                        <span className="flex-1 min-w-0 text-[12.5px] text-[#E9EDEF] break-words">
                          {text}
                        </span>
                        <SendHorizontal className="w-4 h-4 text-[#25D366] shrink-0" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
