"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, Inbox, MessageSquare, Settings2, TrendingUp } from "lucide-react";

// Instagram's own sections, inside Instagram.
//
// They are tabs rather than sidebar entries on purpose. A product that
// answers comments, DMs and story replies grows three or four screens
// per channel, and putting each of them in the left rail buries the
// twenty screens that were already there. Somebody who wants Instagram
// opens Instagram.
//
// The inbox tab is a link out: the real inbox already handles Instagram
// threads, with the composer, the AI and the customer panel. A second
// inbox that only did half of that would be a worse inbox.

const TABS = [
  { href: "/instagram", label: "Overview", icon: Settings2, exact: true },
  { href: "/instagram/comments", label: "Comments", icon: MessageSquare, exact: false },
  { href: "/instagram/results", label: "Results", icon: TrendingUp, exact: false },
  { href: "/inbox?channel=instagram", label: "Inbox", icon: Inbox, exact: false, away: true },
];

export default function InstagramTabs() {
  const pathname = usePathname();

  return (
    <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white/4 border border-white/8 mb-5 w-fit">
      {TABS.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              active ? "bg-accent text-[#050508]" : "text-white/55 hover:text-white/85"
            }`}
          >
            <Icon className="w-4 h-4" />
            {tab.label}
            {tab.away && <ArrowUpRight className="w-3.5 h-3.5 opacity-50" />}
          </Link>
        );
      })}
    </div>
  );
}
