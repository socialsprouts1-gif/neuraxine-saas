import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Clock,
  Inbox,
  Lightbulb,
  Map,
  PlayCircle,
  Rocket,
  Split,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/ui/primitives";
import { GUIDES, lengthLabel, totalMinutes, type Guide } from "@/lib/guides";

// The manual, in the sidebar rather than in a support email.
//
// No auth beyond the dashboard layout and no database: these are pages
// about how the product works, they are the same for everybody, and a
// guide that will not load because a migration has not run is a guide
// nobody reads.

export const metadata = { title: "Guides" };

export const GUIDE_ICONS: Record<Guide["icon"], LucideIcon> = {
  map: Map,
  clock: Clock,
  split: Split,
  rocket: Rocket,
  lightbulb: Lightbulb,
  inbox: Inbox,
  bot: Bot,
  play: PlayCircle,
};

export default function GuidesPage() {
  return (
    <div className="p-6 md:p-8">
      <PageHeader title="Guides" subtitle="Help" />

      {/* One of them is the one to read first, and saying so is worth
          more than listing six equally. */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <span className="text-[15px] font-bold">More guides</span>
        <span className="px-3 py-1 rounded-full text-[12.5px] font-medium bg-[var(--card-bg)] border border-[var(--card-border)] text-white/55">
          {GUIDES.length} guides · about {totalMinutes()} min in all
        </span>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {GUIDES.map((guide, index) => {
          const Icon = GUIDE_ICONS[guide.icon];
          return (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="glass-card p-6 group hover:border-accent/30 transition-colors flex flex-col"
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="w-11 h-11 rounded-xl bg-accent/12 border border-accent/25 flex items-center justify-center flex-shrink-0">
                  <Icon className="w-5 h-5 text-accent-ink" />
                </div>
                <span className="text-[12px] text-white/25 tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
              </div>

              <h2 className="font-semibold mb-2 group-hover:text-accent-ink transition-colors">
                {guide.title}
              </h2>
              <p className="text-[14px] leading-relaxed text-white/50 flex-1">{guide.summary}</p>

              <div className="flex items-center gap-1.5 mt-4 text-[12px] text-white/35">
                {lengthLabel(guide)}
                <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
