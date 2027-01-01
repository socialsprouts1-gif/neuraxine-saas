"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Check, Loader2, Plus } from "lucide-react";
import { InstagramGlyph, WhatsAppGlyph } from "@/components/landing/BrandGlyphs";
import { linkWhatsAppNumber } from "@/app/(dashboard)/contacts/merge-actions";

export interface ChannelInfo {
  contactId: string;
  /** The channel of the chat that is open. */
  current: "whatsapp" | "instagram";
  /** Their WhatsApp number, digits only, or null when there is none yet. */
  phone: string | null;
  /** "@handle", or a plain label, when they are on Instagram. */
  instagram: string | null;
  /** The same person's other chats. */
  otherChats: Array<{ id: string; channel: "whatsapp" | "instagram" }>;
  /** Numbers they wrote in this chat, offered as theirs. */
  numbersInChat: string[];
}

// Where this customer can be reached, and the one step that makes an
// Instagram follower reachable on WhatsApp too: their number. Once both
// are on one contact, their chats show together in the thread.
export default function ChannelCard({ info }: { info: ChannelInfo }) {
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const chatOn = (channel: "whatsapp" | "instagram") =>
    info.otherChats.find((chat) => chat.channel === channel)?.id ?? null;

  const save = (value: string) =>
    startTransition(async () => {
      setResult(null);
      const outcome = await linkWhatsAppNumber(info.contactId, value);
      setResult(
        outcome.ok
          ? { ok: true, text: outcome.message ?? "Saved." }
          : { ok: false, text: outcome.error ?? "Could not save the number." },
      );
      if (outcome.ok) {
        setAdding(false);
        setNumber("");
      }
    });

  const both = Boolean(info.phone && info.instagram);

  return (
    <div className="glass-card p-4">
      <div className="text-[12.5px] text-white/45 mb-2.5">Talks to you on</div>

      <div className="space-y-2">
        <Row
          icon={<WhatsAppGlyph className="w-4 h-4 text-[#25D366]" />}
          label="WhatsApp"
          value={info.phone ? `+${info.phone}` : "No number yet"}
          muted={!info.phone}
          here={info.current === "whatsapp"}
          openId={info.current === "whatsapp" ? null : chatOn("whatsapp")}
        />
        <Row
          icon={<InstagramGlyph className="w-4 h-4 text-[#E4405F]" />}
          label="Instagram"
          value={info.instagram ?? "Not linked"}
          muted={!info.instagram}
          here={info.current === "instagram"}
          openId={info.current === "instagram" ? null : chatOn("instagram")}
        />
      </div>

      {both && (
        <p className="text-[12.5px] text-white/45 mt-3 leading-snug">
          One person on both. Their WhatsApp and Instagram chats show together.
        </p>
      )}

      {!info.phone && !adding && (
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setResult(null);
          }}
          className="btn-secondary w-full justify-center text-sm mt-3"
        >
          <Plus className="w-4 h-4" />
          Add their WhatsApp number
        </button>
      )}

      {!info.phone && adding && (
        <div className="mt-3 space-y-2">
          {info.numbersInChat.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] text-white/45">They sent this number in the chat:</div>
              {info.numbersInChat.map((found) => (
                <button
                  key={found}
                  type="button"
                  disabled={pending}
                  onClick={() => save(found)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-white/12 px-3 py-2 text-sm hover:border-accent/50 disabled:opacity-50"
                >
                  <span className="font-mono">{found}</span>
                  <span className="text-[12px] font-semibold text-accent-ink">Use this</span>
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (number.trim()) save(number);
            }}
            className="flex gap-2"
          >
            <input
              value={number}
              onChange={(event) => setNumber(event.target.value)}
              inputMode="tel"
              placeholder="919876543210"
              aria-label="WhatsApp number with country code"
              className="min-w-0 flex-1 bg-white/5 border border-white/12 rounded-xl px-3 py-2 text-sm placeholder-white/30 focus:outline-none focus:border-accent/50"
            />
            <button
              type="submit"
              disabled={pending || !number.trim()}
              className="btn-primary text-sm px-3 disabled:opacity-50"
            >
              {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </button>
          </form>
          <p className="text-[12px] text-white/40 leading-snug">
            With the country code. If this number is already a contact, the two become one.
          </p>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="text-[12.5px] text-white/45 hover:text-white"
          >
            Cancel
          </button>
        </div>
      )}

      {result && (
        <p
          className={`text-[12.5px] mt-2.5 leading-snug flex items-start gap-1.5 ${
            result.ok ? "text-accent-ink" : "text-red-400"
          }`}
        >
          {result.ok && <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
          {result.text}
        </p>
      )}
    </div>
  );
}

function Row({
  icon,
  label,
  value,
  muted,
  here,
  openId,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  muted: boolean;
  here: boolean;
  openId: string | null;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-8 h-8 rounded-full bg-white/6 grid place-items-center shrink-0">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[12px] text-white/40 leading-none">{label}</div>
        <div className={`text-[13.5px] truncate mt-0.5 ${muted ? "text-white/35" : ""}`}>
          {value}
        </div>
      </div>
      {here ? (
        <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-accent-ink">
          This chat
        </span>
      ) : openId ? (
        <Link
          href={`/inbox?c=${openId}`}
          className="text-[12px] font-semibold text-accent-ink hover:underline"
        >
          Open chat
        </Link>
      ) : null}
    </div>
  );
}
