"use client";

import { usePathname } from "next/navigation";
import { SectionTabs } from "@/components/ui/primitives";
import { tabsFor } from "@/lib/section-tabs";

/**
 * The tab bar, placed once for the whole app.
 *
 * Rendered from the layout rather than added to each page: there are
 * fourteen pages in five groups, and a copy of the same bar in each of
 * them is fourteen chances for one to point at a page that moved — and
 * fourteen more every time a screen is added.
 *
 * The path decides the group, so a new page joins a group by appearing
 * in lib/section-tabs.ts and nowhere else. Pages in no group render
 * nothing at all, which is most of them.
 */
export default function SectionTabsBar() {
  const pathname = usePathname();
  const tabs = tabsFor(pathname);

  if (tabs.length === 0) return null;

  return (
    <div className="px-6 md:px-8 pt-6 md:pt-8 -mb-3">
      <SectionTabs tabs={tabs} current={pathname} />
    </div>
  );
}
