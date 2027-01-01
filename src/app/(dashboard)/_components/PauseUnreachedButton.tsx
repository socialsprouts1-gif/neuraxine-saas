"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { pauseUnreachedAssistants } from "../portal-actions";

/**
 * One press to clear a clash: pauses the assistants that share a number
 * with another live one and so never reply. The one that is answering
 * stays live, so no customer notices anything.
 */
export default function PauseUnreachedButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3 mb-3">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await pauseUnreachedAssistants();
            setProblem(result.ok ? null : (result.error ?? "Could not pause them."));
            router.refresh();
          })
        }
        className="btn-primary text-[13px] disabled:opacity-60"
      >
        {pending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        Pause the ones that never reply
      </button>
      {problem && <span className="text-[12.5px] text-[#F87171]">{problem}</span>}
    </div>
  );
}
