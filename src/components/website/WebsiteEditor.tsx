"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  blankItem,
  getPath,
  setPath,
  type EditorField,
  type EditorSection,
} from "@/lib/website-editor";

// The page editor, as a stack of cards: one per part of the home page.
//
// Each card opens to the words on that part, every one already filled in
// with what the page says now, so changing a sentence is clicking into it
// and typing. Save puts that part live; "Back to original" undoes every
// change to that part at once. Nothing is saved until Save is pressed.

export interface EditorPart {
  section: EditorSection;
  value: Record<string, unknown>;
  /** True when this part has been changed from the original. */
  edited: boolean;
}

type Result = { ok: boolean; message?: string; error?: string };

const INPUT =
  "w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all";

export default function WebsiteEditor({
  parts,
  save,
  reset,
}: {
  parts: EditorPart[];
  save: (key: string, value: Record<string, unknown>) => Promise<Result>;
  reset: (key: string) => Promise<Result>;
}) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-3">
      {parts.map((part) => (
        <PartCard
          key={part.section.key}
          part={part}
          open={open === part.section.key}
          onToggle={() => setOpen(open === part.section.key ? null : part.section.key)}
          save={save}
          reset={reset}
        />
      ))}
    </div>
  );
}

function PartCard({
  part,
  open,
  onToggle,
  save,
  reset,
}: {
  part: EditorPart;
  open: boolean;
  onToggle: () => void;
  save: (key: string, value: Record<string, unknown>) => Promise<Result>;
  reset: (key: string) => Promise<Result>;
}) {
  const router = useRouter();
  const { section } = part;
  const [value, setValue] = useState(part.value);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const shown = section.showPath ? getPath(value, section.showPath) !== false : true;

  const change = (path: string, next: unknown) => {
    setValue((current) => setPath(current, path, next));
    setDirty(true);
    setNote(null);
  };

  const onSave = () =>
    startTransition(async () => {
      const result = await save(section.key, value);
      setNote({ ok: result.ok, text: result.message ?? result.error ?? "" });
      if (result.ok) {
        setDirty(false);
        router.refresh();
      }
    });

  const onReset = () => {
    if (!window.confirm(`Put "${section.title}" back to the original words? Your changes to it will be lost.`)) {
      return;
    }
    startTransition(async () => {
      const result = await reset(section.key);
      setNote({ ok: result.ok, text: result.message ?? result.error ?? "" });
      if (result.ok) {
        setDirty(false);
        router.refresh();
      }
    });
  };

  return (
    <div className="glass-card overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center gap-3 p-4 sm:p-5 text-left hover:bg-white/[0.03] transition-colors"
      >
        <span className="flex-1 min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{section.title}</span>
            {section.showPath && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${
                  shown
                    ? "text-accent-ink border-accent/30 bg-accent/10"
                    : "text-white/45 border-white/12 bg-white/5"
                }`}
              >
                {shown ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                {shown ? "Shown" : "Hidden"}
              </span>
            )}
            {part.edited && (
              <span className="text-[11px] px-2 py-0.5 rounded-full border border-white/12 text-white/55">
                Changed
              </span>
            )}
          </span>
          <span className="block text-xs text-white/50 mt-1">{section.about}</span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-white/40 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="border-t border-white/8 p-4 sm:p-5 space-y-4">
          {section.note && (
            <p className="text-xs leading-relaxed rounded-xl border border-accent/25 bg-accent/8 text-white/75 px-3.5 py-2.5">
              {section.note}
            </p>
          )}

          {section.showPath && (
            <Switch
              label="Show this on my website"
              checked={shown}
              onChange={(checked) => change(section.showPath as string, checked)}
            />
          )}

          <div className={`space-y-4 ${shown ? "" : "opacity-60"}`}>
            {section.fields.map((field) => (
              <FieldBox
                key={field.path}
                field={field}
                value={getPath(value, field.path)}
                onChange={(next) => change(field.path, next)}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onSave}
              disabled={pending || !dirty}
              className="btn-primary text-sm py-2.5 px-5 disabled:opacity-50"
            >
              {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Save
            </button>
            {part.edited && (
              <button
                type="button"
                onClick={onReset}
                disabled={pending}
                className="inline-flex items-center gap-1.5 text-sm text-white/55 hover:text-white px-3 py-2 rounded-xl hover:bg-white/5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Back to original
              </button>
            )}
            {dirty && !pending && <span className="text-xs text-white/45">Not saved yet</span>}
            {note && (
              <span className={`text-xs ${note.ok ? "text-accent-ink" : "text-[#F87171]"}`}>{note.text}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FieldBox({
  field,
  value,
  onChange,
}: {
  field: EditorField;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  if (field.kind === "toggle") {
    return <Switch label={field.label} checked={value !== false} onChange={onChange} />;
  }

  if (field.kind === "list") {
    return <ListBox field={field} items={Array.isArray(value) ? value : []} onChange={onChange} />;
  }

  const text =
    field.kind === "lines"
      ? (Array.isArray(value) ? value : []).map(String).join("\n")
      : typeof value === "string"
        ? value
        : "";

  return (
    <label className="block">
      <span className="block text-xs font-medium text-white/70 mb-1.5">{field.label}</span>
      {field.kind === "text" ? (
        <input
          value={text}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={INPUT}
        />
      ) : (
        <textarea
          value={text}
          placeholder={field.placeholder}
          rows={field.kind === "lines" ? 4 : 3}
          onChange={(e) =>
            onChange(field.kind === "lines" ? e.target.value.split("\n") : e.target.value)
          }
          className={`${INPUT} resize-y leading-relaxed`}
        />
      )}
      {field.hint && <span className="block text-[11px] text-white/40 mt-1.5">{field.hint}</span>}
    </label>
  );
}

function ListBox({
  field,
  items,
  onChange,
}: {
  field: EditorField;
  items: unknown[];
  onChange: (next: unknown[]) => void;
}) {
  const name = field.itemName ?? "item";
  const fields = field.fields ?? [];

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };

  return (
    <div>
      <span className="block text-xs font-medium text-white/70 mb-2">{field.label}</span>
      <div className="space-y-2.5">
        {items.map((item, index) => (
          <div key={index} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-3">
            <div className="flex items-center gap-1">
              <span className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-white/40">
                {name} {index + 1}
              </span>
              <IconButton label={`Move ${name} up`} onClick={() => move(index, index - 1)} disabled={index === 0}>
                <ArrowUp className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label={`Move ${name} down`}
                onClick={() => move(index, index + 1)}
                disabled={index === items.length - 1}
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton
                label={`Remove ${name}`}
                onClick={() => onChange(items.filter((_, i) => i !== index))}
                danger
              >
                <Trash2 className="w-3.5 h-3.5" />
              </IconButton>
            </div>
            {fields.map((sub) => (
              <FieldBox
                key={sub.path}
                field={sub}
                value={getPath(item, sub.path)}
                onChange={(next) => onChange(items.map((v, i) => (i === index ? setPath(v, sub.path, next) : v)))}
              />
            ))}
          </div>
        ))}
      </div>
      {items.length < 40 && (
        <button
          type="button"
          onClick={() => onChange([...items, blankItem(fields)])}
          className="inline-flex items-center gap-1.5 text-sm text-accent-ink mt-2.5 px-3 py-1.5 rounded-lg hover:bg-accent/10"
        >
          <Plus className="w-4 h-4" />
          Add a {name}
        </button>
      )}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`p-1.5 rounded-lg text-white/35 hover:bg-white/8 disabled:opacity-30 disabled:hover:bg-transparent ${
        danger ? "hover:text-[#F87171]" : "hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 text-sm"
    >
      <span
        className={`relative w-10 h-6 rounded-full transition-colors ${checked ? "bg-accent" : "bg-white/15"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-[#FFFFFF] shadow transition-transform ${
            checked ? "translate-x-4" : ""
          }`}
        />
      </span>
      <span className="text-white/80">{label}</span>
    </button>
  );
}
