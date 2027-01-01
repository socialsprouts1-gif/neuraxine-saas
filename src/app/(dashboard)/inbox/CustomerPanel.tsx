"use client";

import { useState, useTransition } from "react";
import { describeAiFailure } from "@/lib/ai-failure";
import {
  Bell,
  CalendarPlus,
  ChevronDown,
  FileText,
  Loader2,
  Phone,
  Sparkles,
  Tag as TagIcon,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { LEAD_STAGES, type LeadStage } from "@/types/portal";
import {
  analyzeThread,
  deleteInternalNote,
  setLeadStage,
  updateContactDetails,
} from "./actions";
import ChannelCard, { type ChannelInfo } from "./ChannelCard";

export interface PanelNote {
  id: string;
  body: string;
  author: string;
  createdAt: string;
}

export interface PanelEvent {
  id: string;
  label: string;
  createdAt: string;
}

export interface CustomerData {
  conversationId: string;
  contactId: string;
  name: string;
  /** What identifies them on screen: their number, or their Instagram handle. */
  waId: string;
  /** Their WhatsApp number, digits only, when they have one. */
  phone?: string | null;
  /** Where they can be reached. */
  channels?: ChannelInfo;
  tags: string[];
  stage: LeadStage;
  score: number | null;
  scoreReasons: string[];
  intent: string | null;
  sentiment: string | null;
  summary: string | null;
  nextAction: string | null;
  source: string | null;
  campaign: string | null;
  dealValue: number | null;
  createdAt: string;
  notes: PanelNote[];
  events: PanelEvent[];
}

// The right rail. Only the four things worth knowing at a glance are open;
// everything else is a heading you can push on. A panel that shows twenty
// fields is a panel nobody reads.
export default function CustomerPanel({
  data,
  onClose,
}: {
  data: CustomerData;
  /** Present on small screens, where the panel is a drawer. */
  onClose?: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [showScore, setShowScore] = useState(false);
  // Older callers pass only waId, which was always the number.
  const phone =
    data.phone !== undefined
      ? data.phone
      : data.waId.startsWith("ig:")
        ? null
        : data.waId.replace(/\D/g, "") || null;
  const [error, setError] = useState<string | null>(null);

  const analyze = () =>
    startTransition(async () => {
      setError(null);
      const result = await analyzeThread(data.conversationId);
      // The provider's own sentence never reaches the screen. This
      // panel sits beside a real customer's name, and "OpenAI rejected
      // the API key (401)" is both unreadable there and nobody's
      // business but the operator's.
      if (!result.ok) setError(describeAiFailure(result.error, "the score").message);
    });

  const changeStage = (stage: LeadStage) =>
    startTransition(async () => {
      await setLeadStage(data.conversationId, data.contactId, stage);
    });

  return (
    <aside className="w-80 border-l border-white/8 flex flex-col flex-shrink-0 min-h-0 bg-[var(--surface-1)]/40">
      <div className="px-4 py-3.5 border-b border-white/8 flex items-center gap-2 flex-shrink-0">
        <span className="text-[12px] font-semibold uppercase tracking-widest text-white/40">
          Customer
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="ml-auto p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* The glance.
            ---------------------------------------------------------------
            Rebuilt as widgets rather than a column of labelled fields. The
            data was all here already — a score, the reasons behind it, a
            stage, a summary, a suggested next move — and it was being
            rendered as five lines of small grey text that nobody reads
            while a customer is waiting for a reply.

            Nothing here is decorative: every number comes from the row,
            and every button goes somewhere real. A widget that looks
            like a control and does nothing is worse than a field. */}
        <div className="p-4 space-y-4">
          <div>
            <div className="font-semibold text-[17px] truncate">{data.name || data.waId}</div>
            <div className="text-[13px] text-white/45 font-mono mt-0.5">{data.waId}</div>
          </div>

          {data.channels && <ChannelCard key={data.contactId} info={data.channels} />}

          {/* How hot, as one number you can read across the room. */}
          {data.score === null ? (
            <button
              type="button"
              onClick={analyze}
              disabled={pending}
              className="btn-secondary w-full justify-center text-sm disabled:opacity-50"
            >
              {pending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              Score this lead
            </button>
          ) : (
            <div
              className="rounded-[1.5rem] p-4 text-[#0D110D]"
              style={{ background: "linear-gradient(160deg, #5FD05E, #45B043)" }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold">Lead score</span>
                <span className="text-[12px] font-bold px-2.5 py-1 rounded-full bg-[#0D110D]/15">
                  {temperature(data.score)}
                </span>
              </div>

              <div className="mt-1.5 font-extrabold leading-none tracking-tight">
                <span className="text-[44px]">{data.score}</span>
                <span className="text-[18px] opacity-55">/100</span>
              </div>

              {/* The score as a shape as well as a figure: ten bars, the
                  filled ones rising. Read before the number is. */}
              <div className="flex items-end gap-[3px] mt-2.5 h-9" aria-hidden>
                {Array.from({ length: 10 }, (_, index) => (
                  <span
                    key={index}
                    className="flex-1 rounded-[3px]"
                    style={{
                      height: `${30 + index * 7}%`,
                      background:
                        index < Math.round(data.score! / 10)
                          ? "#0D110D"
                          : "rgba(13,17,13,0.22)",
                    }}
                  />
                ))}
              </div>

              {(data.nextAction || data.scoreReasons.length > 0) && (
                <button
                  type="button"
                  onClick={() => setShowScore((current) => !current)}
                  className="mt-2.5 text-[13.5px] font-semibold text-left leading-snug flex items-start gap-1 w-full"
                >
                  <span className="flex-1">
                    {data.nextAction ?? "Why this score?"}
                  </span>
                  {data.scoreReasons.length > 0 && (
                    <ChevronDown
                      className={`w-4 h-4 mt-0.5 shrink-0 transition-transform ${
                        showScore ? "rotate-180" : ""
                      }`}
                    />
                  )}
                </button>
              )}

              {showScore && data.scoreReasons.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {data.scoreReasons.map((reason) => (
                    <li key={reason} className="text-[12.5px] text-[#0D110D]/75">
                      + {reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* What you would actually do next, one tap each. Links rather
              than buttons: each one is a screen that already exists. */}
          {/* No number, no call: an Instagram id dialled is a stranger. */}
          <div className={`grid ${phone ? "grid-cols-5" : "grid-cols-4"} gap-1.5`}>
            {phone && <QuickAction icon={Phone} label="Call" href={`tel:+${phone}`} />}
            <QuickAction icon={CalendarPlus} label="Book" href="/appointments" />
            <QuickAction icon={Bell} label="Remind" href="/reminders" />
            <QuickAction icon={FileText} label="Invoice" href="/invoice/list" />
            <QuickAction
              icon={TagIcon}
              label="Tag"
              href={`/contacts?q=${encodeURIComponent(phone ?? data.name)}`}
            />
          </div>

          {/* Where they are, as a path rather than a dropdown. The select
              is still underneath it, because reading where somebody is and
              moving them are different jobs. */}
          <div className="glass-card p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-[12.5px] text-white/45">Pipeline stage</span>
              <span className="text-[12.5px] text-white/35">
                Step {stageIndex(data.stage) + 1} of {OPEN_STAGES.length}
              </span>
            </div>

            <div className="text-[20px] font-bold capitalize mt-0.5">{data.stage}</div>

            <div className="flex items-center gap-1 mt-3" aria-hidden>
              {OPEN_STAGES.map((stage, index) => {
                const here = index === stageIndex(data.stage);
                const done = index < stageIndex(data.stage);
                return (
                  <div key={stage} className="flex items-center flex-1 last:flex-none">
                    <span
                      className={`w-7 h-7 rounded-full grid place-items-center text-[12px] font-bold shrink-0 ${
                        done
                          ? "bg-[var(--accent)] text-[#0D110D]"
                          : here
                            ? "bg-transparent text-[var(--accent-ink)] ring-2 ring-[var(--accent)]"
                            : "bg-white/8 text-white/35"
                      }`}
                    >
                      {done ? "✓" : index + 1}
                    </span>
                    {index < OPEN_STAGES.length - 1 && (
                      <span
                        className={`h-[2px] flex-1 mx-0.5 rounded-full ${
                          done ? "bg-[var(--accent)]" : "bg-white/10"
                        }`}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <select
              value={data.stage}
              disabled={pending}
              onChange={(event) => changeStage(event.target.value as LeadStage)}
              aria-label="Move to stage"
              className="w-full mt-3 bg-white/5 border border-white/12 rounded-full px-3 py-2 text-[13.5px] text-[var(--color-white)] focus:outline-none focus:border-accent/50 capitalize disabled:opacity-50"
            >
              {LEAD_STAGES.map((stage) => (
                <option key={stage} value={stage} className="bg-[var(--surface-3)] capitalize">
                  Move to {stage}
                </option>
              ))}
            </select>
          </div>

          {/* Two numbers worth knowing without opening anything. */}
          <div className="grid grid-cols-2 gap-2.5">
            <StatTile value={daysSince(data.createdAt)} unit="days" label="Since first message" />
            <StatTile
              value={String(data.tags.length)}
              unit={data.tags.length === 1 ? "tag" : "tags"}
              label={data.intent ? `Intent: ${data.intent}` : "No intent read yet"}
            />
          </div>

          {/* The summary, on ink so it reads as the machine talking rather
              than another field of the form. */}
          {data.summary && (
            <div className="on-ink rounded-[1.5rem] p-4">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="w-6 h-6 rounded-full bg-[var(--accent)] grid place-items-center">
                  <Sparkles className="w-3.5 h-3.5 text-[#0D110D]" />
                </span>
                <span className="text-[13px] font-semibold">Summary</span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-white/80">{data.summary}</p>
            </div>
          )}

          {data.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.tags.map((tag) => (
                <span
                  key={tag}
                  className="text-[12.5px] px-3 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {error && (
            <p className="text-[12.5px] text-red-400" role="alert">
              {error}
            </p>
          )}
        </div>

        <Section title="AI summary" defaultOpen={Boolean(data.summary)}>
          {data.summary ? (
            <>
              <p className="text-xs text-white/60 leading-relaxed whitespace-pre-wrap">
                {data.summary}
              </p>
              {data.nextAction && (
                <div className="mt-3 rounded-lg border border-accent/25 bg-accent/8 px-3 py-2">
                  <div className="text-[11px] uppercase tracking-widest text-white/40 mb-0.5">
                    Next best action
                  </div>
                  <div className="text-xs text-accent-ink font-medium">{data.nextAction}</div>
                </div>
              )}
              <button
                type="button"
                onClick={analyze}
                disabled={pending}
                className="text-[12px] text-white/45 hover:text-white mt-2.5 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {pending && <Loader2 className="w-3 h-3 animate-spin" />}
                Re-analyse
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={analyze}
              disabled={pending}
              className="btn-secondary text-xs py-1.5 px-3 disabled:opacity-50"
            >
              {pending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Summarise conversation
            </button>
          )}
        </Section>

        <Section title="Lead information">
          <EditableField
            label="Source"
            value={data.source}
            placeholder="Instagram, Website, Facebook Ads…"
            onSave={(value) => updateContactDetails(data.contactId, { source: value })}
          />
          <EditableField
            label="Campaign"
            value={data.campaign}
            placeholder="Summer Offer"
            onSave={(value) => updateContactDetails(data.contactId, { campaign: value })}
          />
          <EditableField
            label="Potential deal value"
            value={data.dealValue === null ? null : String(data.dealValue)}
            placeholder="25000"
            onSave={(value) =>
              updateContactDetails(data.contactId, {
                dealValue: value.trim() ? Number(value) : null,
              })
            }
          />
        </Section>

        <Section title={`Notes${data.notes.length ? ` (${data.notes.length})` : ""}`}>
          {data.notes.length === 0 ? (
            <p className="text-[12px] text-white/40 leading-relaxed">
              Nothing yet. Add one from the + menu beside the composer — only your team sees it.
            </p>
          ) : (
            <ul className="space-y-2">
              {data.notes.map((note) => (
                <li key={note.id} className="rounded-lg bg-[#FACC15]/6 border border-[#FACC15]/20 p-2.5">
                  <p className="text-xs text-white/70 whitespace-pre-wrap leading-relaxed">
                    {note.body}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-[11px] text-white/35">
                      {note.author} · {relative(note.createdAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        startTransition(async () => {
                          await deleteInternalNote(note.id);
                        })
                      }
                      aria-label="Delete note"
                      className="ml-auto p-1 rounded text-white/30 hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Activity">
          {data.events.length === 0 ? (
            <p className="text-[12px] text-white/40">Nothing recorded yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.events.map((event) => (
                <li key={event.id} className="flex gap-2.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-white/25 mt-1.5 flex-shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs text-white/65 leading-snug">{event.label}</div>
                    <div className="text-[11px] text-white/30">{relative(event.createdAt)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Customer details">
          <Field label="Phone" value={phone ? `+${phone}` : "Not added yet"} />
          <Field label="First seen" value={new Date(data.createdAt).toLocaleDateString()} />
          <Field label="Tags" value={data.tags.join(", ") || "—"} />
        </Section>
      </div>
    </aside>
  );
}

function Section({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-white/8">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="w-full flex items-center gap-2 px-4 py-3 text-left hover:bg-white/3 transition-colors"
      >
        <ChevronDown
          className={`w-3.5 h-3.5 text-white/30 transition-transform ${open ? "" : "-rotate-90"}`}
        />
        <span className="text-xs font-medium text-white/70">{title}</span>
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3 py-1">
      <span className="text-[12px] text-white/40 w-24 flex-shrink-0">{label}</span>
      <span className="text-xs text-white/70 truncate">{value}</span>
    </div>
  );
}

/** Click to edit, blur or Enter to save. No form, no save button per field. */
function EditableField({
  label,
  value,
  placeholder,
  onSave,
}: {
  label: string;
  value: string | null;
  placeholder: string;
  onSave: (value: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const [pending, startTransition] = useTransition();

  const commit = () => {
    setEditing(false);
    if (draft === (value ?? "")) return;
    startTransition(async () => {
      await onSave(draft);
    });
  };

  return (
    <div className="py-1.5">
      <span className="block text-[12px] text-white/40 mb-1">{label}</span>
      {editing ? (
        <input
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") {
              setDraft(value ?? "");
              setEditing(false);
            }
          }}
          placeholder={placeholder}
          className="w-full bg-white/5 border border-white/12 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-white/25 focus:outline-none focus:border-accent/50"
        />
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="w-full text-left text-xs text-white/70 hover:text-white px-2.5 py-1.5 rounded-lg border border-transparent hover:border-white/12 transition-colors"
        >
          {pending ? "Saving…" : value || <span className="text-white/25">{placeholder}</span>}
        </button>
      )}
    </div>
  );
}

function relative(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

/** The stages a lead moves through. Won and lost are endings, not steps. */
const OPEN_STAGES = LEAD_STAGES.filter((stage) => stage !== "won" && stage !== "lost");

function stageIndex(stage: LeadStage): number {
  const index = OPEN_STAGES.indexOf(stage as (typeof OPEN_STAGES)[number]);
  // Won and lost sit past the end rather than at the start, so a closed
  // deal does not render as "step 1".
  return index === -1 ? OPEN_STAGES.length - 1 : index;
}

/** Hot, warm or cold, in the words a salesperson already uses. */
function temperature(score: number): string {
  if (score >= 80) return "Hot";
  if (score >= 50) return "Warm";
  return "Cold";
}

function daysSince(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  return String(Math.max(0, Math.floor((Date.now() - then) / 86_400_000)));
}

/** One of the round buttons under the score. */
function QuickAction({
  icon: Icon,
  label,
  href,
}: {
  icon: typeof Phone;
  label: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex flex-col items-center gap-1 group"
      title={label}
    >
      <span className="w-11 h-11 rounded-full grid place-items-center bg-white/6 border border-white/10 group-hover:bg-[var(--accent)] group-hover:border-transparent transition-colors">
        <Icon className="w-[18px] h-[18px] group-hover:text-[#0D110D] transition-colors" />
      </span>
      <span className="text-[11.5px] text-white/50 group-hover:text-[var(--color-white)]">
        {label}
      </span>
    </Link>
  );
}

function StatTile({ value, unit, label }: { value: string; unit: string; label: string }) {
  return (
    <div className="glass-card p-3.5">
      <div className="font-extrabold leading-none">
        <span className="text-[26px]">{value}</span>
        <span className="text-[13px] text-white/45 ml-1">{unit}</span>
      </div>
      <div className="text-[12px] text-white/45 mt-1.5 leading-snug">{label}</div>
    </div>
  );
}
