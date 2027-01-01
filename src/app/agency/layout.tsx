import type { ReactNode } from "react";
import { requireAgency } from "@/lib/agency";
import SignOutButton from "@/app/(dashboard)/_components/SignOutButton";
import { AgencySidebar, AgencyTabs } from "./_components/AgencyNav";

// The agency's own admin panel.
//
// Its own route rather than a tab inside the dashboard, because the person
// here is running a reselling business: their clients, their prices, their
// payments, their brand. Guarded by ownership rather than by role —
// requireAgency() sends anybody who owns no brand back to the product.

export const dynamic = "force-dynamic";

export default async function AgencyLayout({ children }: { children: ReactNode }) {
  const { brand, email } = await requireAgency();
  const brandName = `${brand.name}${brand.nameAccent}`;

  return (
    <div className="flex h-dvh bg-[var(--app-bg)] overflow-hidden">
      <AgencySidebar brandName={brandName} />
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="flex items-center gap-2 h-16 px-4 md:px-6 border-b border-white/8 bg-[var(--surface-1)] flex-shrink-0">
          <span className="text-xs font-semibold text-accent-ink uppercase tracking-widest truncate min-w-0">
            <span className="lg:hidden">{brandName} · </span>Agency panel
          </span>
          <div className="flex items-center gap-1.5 md:gap-3 ml-auto flex-shrink-0">
            <span className="text-sm text-white/60 hidden md:block truncate max-w-[16rem]">{email}</span>
            <SignOutButton />
          </div>
        </header>
        <AgencyTabs />
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
