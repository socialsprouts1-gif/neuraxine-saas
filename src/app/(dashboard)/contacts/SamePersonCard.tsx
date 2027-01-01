"use client";

import { useState, useTransition } from "react";
import { Loader2, UsersRound } from "lucide-react";
import { InstagramGlyph, WhatsAppGlyph } from "@/components/landing/BrandGlyphs";
import { dismissMergePair, mergeContactPair } from "./merge-actions";

export interface SamePersonPair {
  key: string;
  instagramId: string;
  whatsappId: string;
  instagramLabel: string;
  whatsappLabel: string;
  reason: string;
}

// "Is this the same person?" — asked, never assumed. Merging joins their
// chats and details for good, so it is the business's call, one pair at a
// time, with the reason we think so said plainly.
export default function SamePersonCard({ pairs }: { pairs: SamePersonPair[] }) {
  const [done, setDone] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const act = (pair: SamePersonPair, merge: boolean) => {
    setBusy(pair.key);
    startTransition(async () => {
      const result = merge
        ? await mergeContactPair(pair.whatsappId, pair.instagramId)
        : await dismissMergePair(pair.whatsappId, pair.instagramId);
      setBusy(null);
      if (result.ok) {
        setDone((current) => ({ ...current, [pair.key]: result.message ?? "Done." }));
      } else {
        setErrors((current) => ({
          ...current,
          [pair.key]: result.error ?? "Something went wrong.",
        }));
      }
    });
  };

  if (pairs.length === 0) return null;

  return (
    <div className="glass-card p-5">
      <div className="flex items-center gap-2.5 mb-1">
        <span className="w-9 h-9 rounded-full bg-[var(--accent-soft)] grid place-items-center">
          <UsersRound className="w-[18px] h-[18px] text-accent-ink" />
        </span>
        <h2 className="font-semibold">Same person on WhatsApp and Instagram?</h2>
      </div>
      <p className="text-sm text-white/50 mb-4">
        Merge them and their chats, tags and details become one contact. Their WhatsApp and
        Instagram messages then show together in the inbox.
      </p>

      <ul className="space-y-2.5">
        {pairs.map((pair) => (
          <li key={pair.key} className="rounded-2xl border border-white/10 p-3.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <WhatsAppGlyph className="w-4 h-4 text-[#25D366]" />
                {pair.whatsappLabel}
              </span>
              <span className="text-white/30">and</span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <InstagramGlyph className="w-4 h-4 text-[#E4405F]" />
                {pair.instagramLabel}
              </span>
            </div>
            <div className="text-[12.5px] text-white/45 mt-1">{pair.reason}</div>

            {done[pair.key] ? (
              <div className="text-[13px] text-accent-ink mt-2.5">{done[pair.key]}</div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => act(pair, true)}
                  className="btn-primary text-sm py-2 disabled:opacity-50"
                >
                  {busy === pair.key && <Loader2 className="w-4 h-4 animate-spin" />}
                  Yes, merge them
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => act(pair, false)}
                  className="btn-secondary text-sm py-2 disabled:opacity-50"
                >
                  Not the same person
                </button>
              </div>
            )}
            {errors[pair.key] && !done[pair.key] && (
              <div className="text-[12.5px] text-red-400 mt-2">{errors[pair.key]}</div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
