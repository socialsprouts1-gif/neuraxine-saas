// Which screens are the same job seen from different angles.
//
// Broadcasts, drip sequences, scheduled messages and templates are four
// entries in a thirty-item sidebar, and they are all "sending something
// to somebody". Moving between them meant going back out to the rail and
// finding the neighbour of the page you were already on.
//
// Written down once, here, rather than as a hand-made list of links on
// each page: four copies of the same tab bar is four chances for one of
// them to still point at a page that moved.
//
// Pure data. No server, no React, so a test can read it.

export interface SectionTab {
  label: string;
  href: string;
}

export const SECTIONS: Record<string, SectionTab[]> = {
  messaging: [
    { label: "Broadcasts", href: "/campaigns" },
    { label: "Drip", href: "/drip" },
    { label: "Scheduled", href: "/scheduled" },
    { label: "Templates", href: "/templates" },
  ],
  automate: [
    { label: "Chatbots", href: "/chatbot" },
    { label: "AI assistants", href: "/ai-assistant" },
    { label: "FAQ bot", href: "/faq-bot" },
  ],
  bookings: [
    { label: "Appointments", href: "/appointments" },
    { label: "Reminders", href: "/reminders" },
  ],
  money: [
    { label: "Invoices", href: "/invoice/list" },
    { label: "Plan & billing", href: "/billing" },
    { label: "WhatsApp wallet", href: "/wallet" },
  ],
  help: [
    { label: "Guides", href: "/guides" },
    { label: "Support tickets", href: "/support" },
  ],
};

/**
 * The tabs a given page belongs to, and nothing if it belongs to none.
 *
 * Matched on the exact href rather than a prefix: /invoice/list and
 * /invoice/settings are different pages, and a prefix match would light
 * the Invoices tab while somebody is on a screen it does not lead to.
 */
export function tabsFor(path: string): SectionTab[] {
  for (const tabs of Object.values(SECTIONS)) {
    if (tabs.some((tab) => tab.href === path)) return tabs;
  }
  return [];
}
