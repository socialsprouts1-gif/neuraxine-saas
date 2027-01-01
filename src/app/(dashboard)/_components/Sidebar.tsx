"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import BrandMark from "@/components/ui/BrandMark";
import type { AppBrand } from "@/lib/app-brand";
import { pathAllowed } from "@/lib/features";
import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Building2,
  CalendarCheck,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Code2,
  CreditCard,
  DollarSign,
  Droplets,
  HelpCircle,
  Image as ImageIcon,
  LayoutDashboard,
  LifeBuoy,
  MessageCircle,
  Phone,
  Plug,
  Radio,
  Send,
  Settings,
  Shield,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";
import { ClaudeGlyph, InstagramGlyph } from "@/components/landing/BrandGlyphs";
import type { NavLink } from "@/lib/nav-search";
import { CommandPaletteButton } from "./CommandPalette";

// The navigation, in the order the product presents it. One heading, then
// a flat list in which Leads, Manage and Invoice expand in place. Anything
// not built yet is listed where it belongs and marked, rather than being
// left out of the sequence or linked to a page that does nothing.

interface NavChild {
  label: string;
  href: string;
  soon?: boolean;
}

interface NavItem {
  /**
   * Any component that takes a className, not a Lucide icon specifically.
   *
   * Lucide dropped its brand marks, so the Instagram entry uses the
   * hand-drawn glyph the landing page already had. Both are rendered the
   * same way and the only thing the sidebar needs of either is that it
   * accepts the sizing class.
   */
  icon: (props: { className?: string; strokeWidth?: number }) => ReactNode;
  label: string;
  href: string;
  soon?: boolean;
  /**
   * Hidden until a courier account is connected.
   *
   * Separate from the feature flags: those say what a plan includes,
   * this says whether the thing has anything to talk to. A shipping
   * screen with no courier behind it is a screen where every button
   * fails, which reads as broken rather than unconfigured.
   */
  needsCourier?: boolean;
  children?: NavChild[];
}

/**
 * The line weight every icon in the rail is drawn at.
 *
 * Lucide's default is 2, which at this size is a thick line that reads
 * as a toy next to the rest of the interface. The active row goes back
 * to 2: on a filled accent pill a thin glyph disappears.
 */
const ICON_WEIGHT = 1.75;

const PLATFORM: NavItem[] = [
  { icon: LayoutDashboard, label: "Dashboard", href: "/overview" },
  { icon: MessageCircle, label: "Inbox", href: "/inbox" },
  { icon: BarChart3, label: "Reports", href: "/reports" },
  { icon: ClipboardList, label: "Team & Tasks", href: "/tasks" },
  { icon: Phone, label: "WhatsApp Numbers", href: "/numbers" },
  {
    icon: Users,
    label: "Leads",
    href: "/leads/board",
    children: [
      { label: "Board", href: "/leads/board" },
      { label: "Lead Status", href: "/leads/status" },
    ],
  },
  { icon: Droplets, label: "Drip Campaigns", href: "/drip" },
  { icon: Bell, label: "Reminders", href: "/reminders" },
  { icon: Send, label: "Scheduled", href: "/scheduled" },
  { icon: CalendarCheck, label: "Appointments", href: "/appointments" },
  { icon: CalendarDays, label: "Meetings", href: "/meetings" },
  { icon: LifeBuoy, label: "My support", href: "/support" },
];

interface NavSection {
  heading: string;
  items: NavItem[];
}

/**
 * The rest of the rail, in named groups.
 *
 * It was one unbroken list of nineteen rows, which is a list nobody
 * reads: by the sixth item you are scanning rather than looking, and the
 * thing you want is found by remembering roughly how far down it sits.
 * Nothing is hidden here — every row that was in the list is still in
 * the list — but three headings turn one wall of text into three short
 * ones, and that is the whole of the difference.
 */
const MAIN_SECTIONS: NavSection[] = [
  {
    heading: "Business",
    items: [
      {
        icon: Settings,
        label: "Manage",
        href: "/templates",
        children: [
          { label: "Whatsapp Templates", href: "/templates" },
          { label: "Groups", href: "/groups" },
          { label: "Contacts", href: "/contacts" },
          { label: "Transactions", href: "/transactions" },
          { label: "Campaigns", href: "/campaigns" },
          { label: "Whatsapp Forms", href: "/forms" },
          { label: "Canned Messages", href: "/canned-messages" },
          { label: "Tags", href: "/tags" },
          { label: "Columns", href: "/columns" },
          { label: "Opts Management", href: "/opts" },
          { label: "Automations", href: "/automations" },
        ],
      },
      {
        icon: DollarSign,
        label: "Invoice",
        href: "/invoice/list",
        children: [
          { label: "Invoices", href: "/invoice/list" },
          { label: "Recurring", href: "/invoice/recurring" },
          { label: "Settings", href: "/invoice/settings" },
        ],
      },
      { icon: ShoppingBag, label: "Commerce", href: "/commerce" },
      // Only once a courier account is connected. A shipping screen with
      // no courier behind it is a screen where every button fails.
      { icon: Truck, label: "Shipments", href: "/shipments", needsCourier: true },
      { icon: Wallet, label: "WA Pay", href: "/wa-pay" },
      { icon: ImageIcon, label: "Gallery", href: "/gallery" },
    ],
  },
  {
    heading: "Channels and bots",
    items: [
      { icon: Plug, label: "Integrations", href: "/integrations" },
      // Its own line rather than a card inside Integrations: a business
      // that has never heard of it will not go looking, and this is the
      // one feature people tell each other about.
      { icon: ClaudeGlyph, label: "Connect to Claude", href: "/connect-claude" },
      // Next to Integrations because that is where somebody looks for it,
      // and the two answer the same question from opposite ends: that one
      // connects a service we support, this one lets any system at all
      // tell us what happened.
      { icon: Radio, label: "Connections", href: "/connections" },
      { icon: InstagramGlyph, label: "Instagram", href: "/instagram" },
      { icon: HelpCircle, label: "FAQ Bot", href: "/faq-bot" },
      // Next to the chatbot, because the question is always "which one":
      // the chatbot answers what people type, a flow starts from an event.
      { icon: Workflow, label: "Flows", href: "/flows" },
      { icon: Bot, label: "Chatbot", href: "/chatbot" },
      { icon: Sparkles, label: "AI Assistant", href: "/ai-assistant" },
    ],
  },
  {
    heading: "Account",
    items: [
      { icon: Building2, label: "Organizations", href: "/organizations" },
      { icon: Code2, label: "API Endpoints", href: "/api-endpoints" },
      { icon: CreditCard, label: "Billing", href: "/billing" },
      { icon: Wallet, label: "WhatsApp Wallet", href: "/wallet" },
      // Reference rather than daily work — somebody who needs it goes
      // looking, and it should not sit between the Dashboard and the
      // Inbox for everyone who does not.
      { icon: BookOpen, label: "Guides", href: "/guides" },
      { icon: Settings, label: "Settings", href: "/settings" },
    ],
  },
];

/**
 * Every destination in the rail, flattened, for the command palette.
 *
 * Built from the same two lists the sidebar renders, so a screen added
 * to the menu is searchable without anybody remembering to add it here
 * as well — which is exactly the kind of thing nobody remembers.
 */
export const NAV_LINKS: NavLink[] = [
  ...PLATFORM.flatMap((item) =>
    item.children
      ? item.children
          .filter((child) => !child.soon)
          .map((child) => ({
            label: child.label,
            href: child.href,
            group: "Platform",
            parent: item.label,
          }))
      : item.soon
        ? []
        : [{ label: item.label, href: item.href, group: "Platform" }]
  ),
  ...MAIN_SECTIONS.flatMap((section) =>
    section.items.flatMap((item) =>
      item.children
        ? item.children
            .filter((child) => !child.soon)
            .map((child) => ({
              label: child.label,
              href: child.href,
              group: section.heading,
              parent: item.label,
            }))
        : item.soon
          ? []
          : [{ label: item.label, href: item.href, group: section.heading }]
    )
  ),
];

/**
 * Everything below the brand mark. Shared by the More drawer and the
 * mobile drawer so the two can never drift — one list, rendered twice.
 */
export function SidebarNav({
  isPlatformAdmin = false,
  ownsBrand = false,
  features = {},
  courierConnected = false,
  onNavigate,
}: {
  isPlatformAdmin?: boolean;
  /** Whether this person resells the product under their own brand. */
  ownsBrand?: boolean;
  /** Feature key → allowed. A key that is absent counts as allowed. */
  features?: Record<string, boolean>;
  /** Whether a courier account is connected, for the entries that need one. */
  courierConnected?: boolean;
  /** Called when a link is followed, so the drawer can shut behind it. */
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  // Hidden here and refused on the page itself. Hiding alone would leave a
  // bookmarked URL working, which is not what "off" means to anyone.
  const visible = (items: NavItem[]): NavItem[] =>
    items
      .filter((item) => pathAllowed(item.href, features))
      .filter((item) => !item.needsCourier || courierConnected)
      .map((item) =>
        item.children
          ? { ...item, children: item.children.filter((child) => pathAllowed(child.href, features)) }
          : item
      )
      // A parent whose every child is switched off has nothing left to open.
      .filter((item) => !item.children || item.children.length > 0);

  const platform = visible(PLATFORM);
  const sections = MAIN_SECTIONS.map((section) => ({
    heading: section.heading,
    items: visible(section.items),
  })).filter((section) => section.items.length > 0);

  return (
    <>
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4 overscroll-contain">
        {/* Above everything, because the whole point of it is to save
            reading the rest. */}
        <div className="mb-4">
          <CommandPaletteButton />
        </div>

        <div className="text-[11px] font-semibold uppercase tracking-widest text-white/30 px-3 mb-2">
          Platform
        </div>
        <div className="space-y-0.5 mb-4">
          {platform.map((item) => (
            <NavEntry key={item.label} item={item} pathname={pathname} onNavigate={onNavigate} />
          ))}
        </div>

        {sections.map((section) => (
          <div key={section.heading} className="mb-4 last:mb-0">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-white/30 px-3 mb-2">
              {section.heading}
            </div>
            <div className="space-y-0.5">
              {section.items.map((item) => (
                <NavEntry
                  key={item.label}
                  item={item}
                  pathname={pathname}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* An agency reselling under their own name. Their clients and their
          branding live on a screen of their own, because none of it is a
          thing a workspace has — and without a link to it they would have
          to be told the URL, once, and remember it. */}
      {ownsBrand && (
        <div className="border-t border-white/8 p-3 flex-shrink-0">
          <Link
            href="/agency"
            onClick={onNavigate}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-accent-ink hover:bg-accent/10 transition-all"
          >
            <Store className="w-4 h-4 flex-shrink-0" />
            Agency panel
          </Link>
        </div>
      )}

      {/* Only rendered for platform staff. Hiding it is a convenience, not the
          control — /admin re-checks server-side and RLS enforces the rest. */}
      {isPlatformAdmin && (
        <div className="border-t border-white/8 p-3 flex-shrink-0">
          <Link
            href="/admin"
            onClick={onNavigate}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-[#A855F7] hover:bg-[#A855F7]/10 transition-all"
          >
            <Shield className="w-4 h-4 flex-shrink-0" />
            Admin panel
          </Link>
        </div>
      )}
    </>
  );
}

/**
 * The brand block at the top of both the rail and the drawer.
 *
 * Reads what was uploaded under Admin → Landing → Brand. It used to be
 * hardcoded, so an operator could upload a logo, see it on the landing
 * page, and still be looking at the stock mark on every screen they
 * actually work in.
 */
export function SidebarBrand({ brand }: { brand?: AppBrand }) {
  const name = brand?.name?.trim() || "Neura";
  const accent = brand?.nameAccent?.trim() ?? "Chat";

  return (
    <div className="flex items-center gap-2.5 px-4 h-16 flex-shrink-0">
      <BrandMark
        size={34}
        src={brand?.logoUrl}
        alt={[name, accent].filter(Boolean).join(" ")}
        letter={brand?.agency ? name : undefined}
        plain
      />
      <div className="min-w-0">
        <div className="font-bold text-sm leading-tight whitespace-nowrap">
          {name} {accent && <span className="gradient-text-green">{accent}</span>}
        </div>
        <div className="text-[11px] uppercase tracking-widest text-white/30">
          {brand?.tagline?.trim() || "Business inbox"}
        </div>
      </div>
    </div>
  );
}

/**
 * The permanent rail, on screens wide enough to spare 240px for it.
 *
 * Every screen, named, in one column. It was briefly eight icons with a
 * More drawer, which is tidier and worse: a product that does thirty
 * things has thirty screens somebody needs to reach, and hiding
 * twenty-two of them behind a press means the ones in the drawer stop
 * being used. The list is long because the product is large, and a name
 * you can scan beats an icon you have to recognise.
 *
 * Below the desktop breakpoint it is not rendered at all rather than
 * hidden with CSS — on a phone it was taking most of the screen and
 * pushing every page off the right edge, which is what made the whole
 * product unusable on a phone. MobileNav's drawer carries the same list
 * instead.
 */
export default function Sidebar({
  isPlatformAdmin = false,
  ownsBrand = false,
  features = {},
  courierConnected = false,
  brand,
}: {
  isPlatformAdmin?: boolean;
  ownsBrand?: boolean;
  features?: Record<string, boolean>;
  courierConnected?: boolean;
  brand?: AppBrand;
}) {
  return (
    // A floating ink rail, not a bordered column. The gap around it and
    // the radius are what make the page read as cards on a surface; a
    // full-height panel flush to the edge with a hairline border is the
    // same colours arranged as a spreadsheet.
    <aside className="on-ink hidden lg:flex flex-col w-60 rounded-[1.75rem] my-3 ml-3 h-[calc(100dvh-1.5rem)] sticky top-3 flex-shrink-0 overflow-hidden">
      <SidebarBrand brand={brand} />
      <SidebarNav
        isPlatformAdmin={isPlatformAdmin}
        ownsBrand={ownsBrand}
        features={features}
        courierConnected={courierConnected}
      />
    </aside>
  );
}

/**
 * One nav row. A parent stays open while you are anywhere inside it, so the
 * child you came from is still on screen when you land.
 *
 * An item marked `soon` is rendered in place but not linked: leaving it out
 * would break the sequence, and linking it would promise a page that does
 * nothing.
 */
function NavEntry({
  item,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const inside = item.children?.some((child) => pathname === child.href) ?? false;
  const [open, setOpen] = useState(inside);

  if (item.children) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open || inside}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-full text-sm font-medium transition-all duration-200 ${
            inside ? "text-accent-ink" : "text-white/60 hover:text-white hover:bg-white/5"
          }`}
        >
          <item.icon
            strokeWidth={ICON_WEIGHT}
            className={`w-[18px] h-[18px] flex-shrink-0 ${inside ? "text-accent-ink" : ""}`}
          />
          {item.label}
          <ChevronRight
            className={`ml-auto w-3.5 h-3.5 transition-transform ${
              open || inside ? "rotate-90" : ""
            }`}
          />
        </button>

        {(open || inside) && (
          <div className="ml-4 pl-3 border-l border-white/8 space-y-0.5 mt-0.5 mb-1">
            {item.children.map((child) =>
              child.soon ? (
                <SoonRow key={child.label} label={child.label} />
              ) : (
                <Link
                  key={child.href}
                  href={child.href}
                  onClick={onNavigate}
                  className={`block px-3 py-2 rounded-lg text-[14px] transition-colors ${
                    pathname === child.href
                      ? "text-accent-ink bg-accent/8"
                      : "text-white/50 hover:text-white hover:bg-white/5"
                  }`}
                >
                  {child.label}
                </Link>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  if (item.soon) {
    return <SoonRow label={item.label} icon={item.icon} />;
  }

  const isActive = pathname === item.href;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      // A solid pill, not a tinted outline. On a dark rail a 10% wash
      // reads as "slightly different" at a glance; the point of the
      // marker is to be findable without reading, which is what the
      // filled shape does and the tint does not.
      className={`flex items-center gap-3 px-3 py-2.5 rounded-full text-sm font-medium transition-all duration-200 ${
        isActive
          ? "bg-[var(--accent)] text-[#0D110D] font-semibold"
          : "text-white/60 hover:text-white hover:bg-white/5"
      }`}
    >
      <item.icon
        strokeWidth={isActive ? 2 : ICON_WEIGHT}
        className={`w-[18px] h-[18px] flex-shrink-0 ${isActive ? "text-[#0D110D]" : ""}`}
      />
      {item.label}
      {isActive && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[#0D110D]" />}
    </Link>
  );
}

/** Holds an unbuilt item's place without pretending it is clickable. */
function SoonRow({
  label,
  icon: Icon,
}: {
  label: string;
  icon?: (props: { className?: string }) => ReactNode;
}) {
  return (
    <div
      title="Not built yet"
      aria-disabled="true"
      className={`flex items-center gap-3 px-3 rounded-xl text-white/25 cursor-default ${
        Icon ? "py-2 text-sm font-medium" : "py-1.5 text-[14px]"
      }`}
    >
      {Icon && <Icon className="w-4 h-4 flex-shrink-0" />}
      {label}
      <span className="ml-auto text-[11px] uppercase tracking-wider text-white/20">soon</span>
    </div>
  );
}
