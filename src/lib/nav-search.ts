// Finding a screen by typing part of its name.
//
// The rail carries thirty-odd destinations once the sub-items are
// counted, which is the right number for a product that does this much
// and the wrong number to read top to bottom at the moment you want one
// of them. Typing three letters beats scanning four groups.
//
// Pure, and ranked rather than filtered: "set" should put Settings above
// Invoice Settings, and a plain `includes` cannot do that.

export interface NavLink {
  label: string;
  href: string;
  /** The heading it sits under, shown beside the result. */
  group: string;
  /** The parent entry, for a child row like Invoice → Recurring. */
  parent?: string;
}

/** How many results are worth showing before the list becomes a list. */
export const MAX_RESULTS = 8;

/**
 * Screens that live inside another screen rather than in the rail.
 *
 * Instagram's own tabs are the reason this exists: they were kept out of
 * the sidebar on purpose, so that one channel does not take four rows of
 * a rail that already has twenty — but somebody who types "comments"
 * still means a screen, and the search should find it.
 */
export const EXTRA_DESTINATIONS: NavLink[] = [
  {
    label: "Comments",
    href: "/instagram/comments",
    group: "Channels and bots",
    parent: "Instagram",
  },
  {
    label: "Results",
    href: "/instagram/results",
    group: "Channels and bots",
    parent: "Instagram",
  },
  {
    label: "Instagram messages",
    href: "/inbox?channel=instagram",
    group: "Channels and bots",
    parent: "Inbox",
  },
];

/**
 * Everything the search can reach: the rail, plus the screens inside it.
 *
 * A screen already in the rail is not repeated, so adding one to the
 * sidebar later quietly removes the duplicate rather than showing the
 * same destination twice.
 */
export function allDestinations(nav: NavLink[]): NavLink[] {
  const already = new Set(nav.map((link) => link.href));
  return [...nav, ...EXTRA_DESTINATIONS.filter((link) => !already.has(link.href))];
}

/**
 * Every letter of the query, in order, somewhere in the text.
 *
 * What makes "wapay" find "WA Pay" and "igcom" find Instagram comments,
 * without either having to be spelled the way the menu spells it.
 */
function subsequence(haystack: string, needle: string): boolean {
  let at = 0;
  for (const letter of needle) {
    at = haystack.indexOf(letter, at);
    if (at === -1) return false;
    at += 1;
  }
  return true;
}

/**
 * How well one link answers the query. Higher is better, 0 is no match.
 *
 * The order of these tests is the whole design: an exact name beats a
 * prefix, a prefix beats a word inside the name, and a scattering of the
 * right letters comes last — so that typing a full word never buries the
 * thing it names under something that merely contains the letters.
 */
export function score(link: NavLink, query: string): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 1;

  const label = link.label.toLowerCase();
  const full = link.parent ? `${link.parent.toLowerCase()} ${label}` : label;

  if (label === needle) return 100;
  if (label.startsWith(needle)) return 80;
  // A word inside the name: "pay" finding "WA Pay".
  if (label.includes(` ${needle}`)) return 60;
  if (label.includes(needle)) return 40;
  // The parent counts, so "invoice rec" finds Recurring.
  if (full.includes(needle)) return 30;
  if (subsequence(label.replace(/\s+/g, ""), needle.replace(/\s+/g, ""))) return 20;
  if (subsequence(full.replace(/\s+/g, ""), needle.replace(/\s+/g, ""))) return 10;
  return 0;
}

/** The best matches, best first, capped. Ties keep the menu's own order. */
export function rankLinks(links: NavLink[], query: string, limit = MAX_RESULTS): NavLink[] {
  const scored = links
    .map((link, index) => ({ link, index, points: score(link, query) }))
    .filter((entry) => entry.points > 0);

  scored.sort((a, b) => (b.points === a.points ? a.index - b.index : b.points - a.points));
  return scored.slice(0, limit).map((entry) => entry.link);
}
