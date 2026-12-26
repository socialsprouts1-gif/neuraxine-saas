"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import { COLOUR_SWATCHES } from "@/lib/website-editor";

// Two colours, picked by tapping a dot.
//
// A hex code is what the database wants and the last thing a shop owner
// knows, so the ready-made dots come first and the code is there for
// whoever has one from their logo designer.

type Result = { ok: boolean; message?: string; error?: string };

const HEX = /^#[0-9A-Fa-f]{6}$/;

export default function ColourPicker({
  main,
  second,
  save,
}: {
  main: string;
  second: string;
  save: (main: string, second: string) => Promise<Result>;
}) {
  const router = useRouter();
  const [first, setFirst] = useState(main);
  const [other, setOther] = useState(second);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = first !== main || other !== second;

  const onSave = () =>
    startTransition(async () => {
      const result = await save(first, other);
      setNote({ ok: result.ok, text: result.message ?? result.error ?? "" });
      if (result.ok) router.refresh();
    });

  const preview = HEX.test(first) ? first : "#7C3AED";
  const preview2 = HEX.test(other) ? other : preview;

  return (
    <div className="space-y-5">
      <Row
        label="Main colour"
        hint="Buttons, links and headings."
        value={first}
        onChange={(v) => {
          setFirst(v);
          setNote(null);
        }}
      />
      <Row
        label="Second colour (optional)"
        hint="Blends with the main colour in headings and the top banner. Leave empty for a darker shade of the main one."
        value={other}
        onChange={(v) => {
          setOther(v);
          setNote(null);
        }}
        clearable
      />

      <div className="rounded-xl border border-white/10 bg-[#FFFFFF] p-4 flex flex-wrap items-center gap-4">
        <span
          className="text-lg font-extrabold bg-clip-text text-transparent"
          style={{ backgroundImage: `linear-gradient(135deg, ${preview}, ${preview2})` }}
        >
          Your heading looks like this
        </span>
        <span
          className="px-4 py-2 rounded-full text-sm font-semibold text-[#FFFFFF]"
          style={{ background: `linear-gradient(135deg, ${preview}, ${preview2})` }}
        >
          Button
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={pending || !dirty}
          className="btn-primary text-sm py-2.5 px-5 disabled:opacity-50"
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Save colours
        </button>
        {note && (
          <span className={`text-xs ${note.ok ? "text-accent-ink" : "text-[#F87171]"}`}>{note.text}</span>
        )}
      </div>
    </div>
  );
}

function Row({
  label,
  hint,
  value,
  onChange,
  clearable,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  clearable?: boolean;
}) {
  const current = value.trim().toUpperCase();
  return (
    <div>
      <span className="block text-sm font-medium mb-1">{label}</span>
      <span className="block text-xs text-white/45 mb-2.5">{hint}</span>
      <div className="flex flex-wrap items-center gap-2">
        {COLOUR_SWATCHES.map((swatch) => {
          const picked = current === swatch.hex;
          return (
            <button
              key={swatch.hex}
              type="button"
              onClick={() => onChange(swatch.hex)}
              aria-label={swatch.name}
              aria-pressed={picked}
              title={swatch.name}
              className={`w-8 h-8 rounded-full grid place-items-center ring-offset-2 ring-offset-transparent transition-transform hover:scale-110 ${
                picked ? "ring-2 ring-white/70" : ""
              }`}
              style={{ background: swatch.hex }}
            >
              {picked && <Check className="w-4 h-4 text-[#FFFFFF]" />}
            </button>
          );
        })}

        {/* Any colour at all, for a logo that is none of the above. */}
        <label
          className="w-8 h-8 rounded-full border border-dashed border-white/30 grid place-items-center cursor-pointer overflow-hidden relative"
          title="Any other colour"
          style={HEX.test(value) && !COLOUR_SWATCHES.some((s) => s.hex === current) ? { background: value } : undefined}
        >
          <span className="text-white/50 text-sm leading-none">+</span>
          <input
            type="color"
            value={HEX.test(value) ? value : "#7C3AED"}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            className="absolute inset-0 opacity-0 cursor-pointer"
            aria-label="Any other colour"
          />
        </label>

        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={clearable ? "None" : "#16A34A"}
          className="w-28 bg-white/5 border border-white/12 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white placeholder-white/30 focus:outline-none focus:border-accent/50"
          aria-label={`${label} code`}
        />
        {clearable && value && (
          <button type="button" onClick={() => onChange("")} className="text-xs text-white/45 hover:text-white">
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
