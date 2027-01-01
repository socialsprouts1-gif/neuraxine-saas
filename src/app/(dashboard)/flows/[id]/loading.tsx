import { Loader2 } from "lucide-react";

// Shown the moment a flow is opened, while the builder loads — so a new
// flow visibly opens instead of the page appearing to ignore the press.
export default function Loading() {
  return (
    <div className="p-4 md:p-6 lg:p-8">
      <div className="glass-card px-5 py-4 mb-4 flex items-center gap-3">
        <Loader2 className="w-5 h-5 animate-spin text-accent-ink" />
        <span className="text-[16px] font-bold">Opening your flow…</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_340px]">
        <div className="glass-card h-40 lg:h-[60vh] animate-pulse" />
        <div className="glass-card h-[50vh] lg:h-[60vh] animate-pulse" />
        <div className="glass-card h-40 lg:h-[60vh] animate-pulse" />
      </div>
    </div>
  );
}
