"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CreditCard,
  LayoutDashboard,
  LifeBuoy,
  Palette,
  Receipt,
  ReceiptText,
  Ticket,
  Users,
  Wallet,
  PanelsTopLeft,
} from "lucide-react";

// The agency's own admin panel: the platform owner's panel, cut down to
// the agency's own clients. Nothing here reaches another agency's clients
// or anything that is the platform's alone (Meta setup, email servers,
// message prices, the database).
export const AGENCY_SECTIONS = [
  {
    label: "Overview",
    items: [{ icon: LayoutDashboard, label: "Dashboard", href: "/agency" }],
  },
  {
    label: "Clients",
    items: [
      { icon: Building2, label: "Clients", href: "/agency/clients" },
      { icon: Users, label: "Users", href: "/agency/users" },
      { icon: LifeBuoy, label: "Support tickets", href: "/agency/tickets" },
    ],
  },
  {
    label: "Money",
    items: [
      { icon: CreditCard, label: "Plans", href: "/agency/plans" },
      { icon: Ticket, label: "Coupons", href: "/agency/coupons" },
      { icon: Receipt, label: "Orders", href: "/agency/orders" },
      { icon: Wallet, label: "Payments", href: "/agency/payments" },
    ],
  },
  {
    label: "Your brand",
    items: [
      { icon: PanelsTopLeft, label: "Website", href: "/agency/website" },
      { icon: Palette, label: "Brand and domain", href: "/agency/brand" },
      { icon: ReceiptText, label: "Your bill", href: "/agency/bill" },
    ],
  },
];

function useActive() {
  const pathname = usePathname();
  return (href: string) =>
    href === "/agency" ? pathname === "/agency" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The rail on a wide screen. */
export function AgencySidebar({ brandName }: { brandName: string }) {
  const isActive = useActive();
  return (
    <aside className="hidden lg:flex w-64 flex-col border-r border-white/8 bg-[var(--surface-1)] flex-shrink-0">
      <div className="flex items-center gap-2.5 px-4 h-16 border-b border-white/8 flex-shrink-0">
        <div className="w-8 h-8 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center flex-shrink-0">
          <Building2 className="w-4 h-4 text-accent-ink" />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-sm leading-tight truncate">{brandName}</div>
          <div className="text-[11px] uppercase tracking-widest text-accent-ink">Agency</div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5 overscroll-contain">
        {AGENCY_SECTIONS.map((section) => (
          <div key={section.label}>
            <div className="text-[11px] font-semibold uppercase tracking-widest text-white/30 px-3 mb-2">
              {section.label}
            </div>
            <div className="space-y-0.5">
              {section.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                    isActive(item.href)
                      ? "bg-accent/12 text-accent-ink border border-accent/25"
                      : "text-white/60 hover:text-white hover:bg-white/5"
                  }`}
                >
                  <item.icon className="w-4 h-4 flex-shrink-0" />
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="px-3 py-3 border-t border-white/8">
        <Link
          href="/overview"
          className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-white/50 hover:text-white hover:bg-white/5"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to my workspace
        </Link>
      </div>
    </aside>
  );
}

/** A scrolling row of the same links on a phone. */
export function AgencyTabs() {
  const isActive = useActive();
  const items = AGENCY_SECTIONS.flatMap((section) => section.items);
  return (
    <nav className="lg:hidden flex gap-1.5 overflow-x-auto px-4 py-2.5 border-b border-white/8 bg-[var(--surface-1)] [scrollbar-width:none]">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-medium border ${
            isActive(item.href)
              ? "bg-accent/12 text-accent-ink border-accent/30"
              : "text-white/60 border-white/10"
          }`}
        >
          <item.icon className="w-3.5 h-3.5" />
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
