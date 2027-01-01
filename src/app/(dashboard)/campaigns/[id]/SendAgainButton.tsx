"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCw } from "lucide-react";
import { retryCampaignFailures } from "@/app/(dashboard)/campaign-actions";

/** Sends the campaign again to the people a second try can still reach. */
export default function SendAgainButton({
  campaignId,
  count,
}: {
  campaignId: string;
  count: number;
}) {
  const router = useRouter();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  const send = () => {
    setNote(null);
    startTransition(async () => {
      const result = await retryCampaignFailures(campaignId);
      setConfirming(false);
      setNote({
        ok: result.ok,
        text: result.ok
          ? (result.message ?? "Sending again.")
          : (result.error ?? "Could not send again."),
      });
      router.refresh();
    });
  };

  const people = `${count.toLocaleString("en-IN")} ${count === 1 ? "person" : "people"}`;

  return (
    <div className="flex flex-wrap items-center gap-3">
      {confirming ? (
        <>
          <span className="text-[13px] text-white/70">Send this campaign again to {people}?</span>
          <button type="button" onClick={send} disabled={pending} className="btn-primary text-sm">
            {pending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RotateCw className="w-4 h-4" />
            )}
            {pending ? "Sending…" : "Yes, send again"}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={pending}
            className="text-[13px] text-white/45 hover:text-white"
          >
            Cancel
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="btn-primary text-sm">
          <RotateCw className="w-4 h-4" />
          Send again to {people}
        </button>
      )}
      {note && (
        <span
          className={`text-[12.5px] ${note.ok ? "text-accent-ink" : "text-[#F87171]"}`}
          role="status"
        >
          {note.text}
        </span>
      )}
    </div>
  );
}
