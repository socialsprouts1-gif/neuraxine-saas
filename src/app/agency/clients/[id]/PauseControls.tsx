"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { setClientSuspended } from "../../actions";

export default function PauseControls({
  orgId,
  paused,
  reason: initialReason,
}: {
  orgId: string;
  paused: boolean;
  reason: string;
}) {
  const router = useRouter();
  const [reason, setReason] = useState(initialReason);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (suspend: boolean) =>
    startTransition(async () => {
      const data = new FormData();
      data.set("org_id", orgId);
      data.set("suspend", String(suspend));
      data.set("reason", reason);
      const result = await setClientSuspended(data);
      setNote(result.ok ? (result.message ?? "Saved.") : (result.error ?? "Could not save."));
      if (result.ok) router.refresh();
    });

  return (
    <div className="space-y-3">
      {!paused && (
        <div>
          <span className="block text-xs font-medium text-white/70 mb-1.5">What should they be told?</span>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="This month's payment has not come through."
            className="w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50"
          />
          <p className="text-[12px] text-white/35 mt-1.5">Everyone in their account sees this on every screen.</p>
        </div>
      )}
      {paused && reason && <p className="text-sm text-white/60">Told them: “{reason}”</p>}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => run(!paused)}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-colors disabled:opacity-50 ${
            paused
              ? "bg-accent text-[#050508] hover:brightness-110"
              : "bg-[#F87171]/15 text-[#F87171] border border-[#F87171]/30 hover:bg-[#F87171]/25"
          }`}
        >
          {pending && <Loader2 className="w-4 h-4 animate-spin" />}
          {paused ? "Switch the account back on" : "Pause this account"}
        </button>
        {note && <span className="text-xs text-white/50">{note}</span>}
      </div>
    </div>
  );
}
