"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import FeatureGrid from "@/app/(admin)/admin/FeatureGrid";
import { saveAgencyPlanFeatures } from "../actions";

/** What one of the agency's plans includes, folded away until opened. */
export default function AgencyPlanFeatures({
  planId,
  planName,
  enabled,
}: {
  planId: string;
  planName: string;
  enabled: Record<string, boolean>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 pt-3 border-t border-white/8">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex items-center gap-2 text-xs text-accent-ink"
      >
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "" : "-rotate-90"}`} />
        {open ? "Hide features" : "Choose features"}
      </button>
      {open && (
        <div className="mt-4">
          <FeatureGrid
            action={saveAgencyPlanFeatures}
            hiddenFields={{ plan_id: planId }}
            enabled={enabled}
            note={`What a client on ${planName} can use. Leave everything ticked to include all features, including new ones added later.`}
            submitLabel={`Save ${planName}`}
          />
        </div>
      )}
    </div>
  );
}
