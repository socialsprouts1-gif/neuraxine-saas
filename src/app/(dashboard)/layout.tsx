import { requireOrg } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { loadSiteContent } from "@/lib/site-content-server";
import { appBrand } from "@/lib/app-brand";
import { currentBrand } from "@/lib/brand-server";
import Sidebar from "./_components/Sidebar";
import CommandPalette from "./_components/CommandPalette";
import TopBar from "./_components/TopBar";
import WalletChip from "./_components/WalletChip";
import BillingBanner from "./_components/BillingBanner";
import PaywallGate from "./_components/PaywallGate";
import SuspendedBanner from "./_components/SuspendedBanner";
import NumberAlertBanner from "./_components/NumberAlertBanner";
import ReminderWatcher from "./_components/ReminderWatcher";
import ScheduleTicker from "./_components/ScheduleTicker";
import SectionTabsBar from "./_components/SectionTabsBar";
import { brandsIOwn } from "@/lib/brand-access";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // requireOrg redirects to /setup when Supabase isn't configured and to
  // /auth/login when there's no session, so both cases are handled before
  // anything here renders.
  const { orgId, orgName, user, isPlatformAdmin, features, suspended, brandId } = await requireOrg();

  // Whether this person also resells the product under their own name.
  // Empty for everybody who does not, which is almost everybody.
  const ownsBrand = (await brandsIOwn()).length > 0;

  // Read once here rather than in each of the three components that draw
  // it: the sidebar and the mobile drawer are client components, so every
  // one of them would otherwise be a separate query on every navigation.
  const [site, agency] = await Promise.all([loadSiteContent(), currentBrand()]);
  const brand = appBrand(site.brand, Boolean(agency));

  // Whether a courier account is connected, for the nav entries that
  // need one. A shipping screen with nothing behind it is a screen where
  // every button fails, which reads as broken rather than unconfigured.
  const { data: courier } = await (await createClient())
    .from("org_integrations")
    .select("provider")
    .eq("org_id", orgId)
    .eq("provider", "shiprocket")
    .maybeSingle();
  const courierConnected = Boolean(courier);

  return (
    // h-dvh, never h-screen. 100vh on a phone counts the space behind
    // the browser's URL bar, so the shell ends up taller than the screen
    // and the header at the top of it is pushed out of reach — the menu
    // "goes up" and cannot be scrolled back to, because the thing that
    // scrolls is inside the shell rather than the page.
    <div className="flex h-dvh bg-[var(--app-bg)] overflow-hidden">
      {/* Listens for ⌘K anywhere in the product, so it works from a
          screen whose own search box has the focus. */}
      <CommandPalette />
      <Sidebar
        isPlatformAdmin={isPlatformAdmin}
        ownsBrand={ownsBrand}
        features={features}
        courierConnected={courierConnected}
        brand={brand}
      />
      {/* The paper the pages sit on. Inset from the rail and the window so
          the page tint shows around it, which is the whole structure of
          the design: a tinted page, a dark rail, and white sheets
          floating between them. */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 panel-page">
        <TopBar
          orgName={orgName}
          userEmail={user.email ?? ""}
          isPlatformAdmin={isPlatformAdmin}
          ownsBrand={ownsBrand}
          features={features}
          courierConnected={courierConnected}
          brand={brand}
          wallet={<WalletChip orgId={orgId} />}
        />
        <BillingBanner orgId={orgId} brandId={brandId} isPlatformAdmin={isPlatformAdmin} />
        <PaywallGate orgId={orgId} brandId={brandId} isPlatformAdmin={isPlatformAdmin} />
        {suspended && <SuspendedBanner reason={suspended.reason} />}
        <NumberAlertBanner orgId={orgId} />
        {/* Scrolls for ordinary pages; the inbox fills exactly this height
            and manages its own internal scrolling instead.

            The tabs live inside the scroller rather than above it so they
            move with the page: pinned, they would eat sixty pixels of a
            phone screen on every screen that has them. */}
        <main className="flex-1 overflow-y-auto min-h-0">
          <SectionTabsBar />
          {children}
        </main>
      </div>

      {/* Here rather than on the reminders page: a reminder that only
          appears on the page about reminders is one nobody is looking at.
          It renders nothing at all until something is due. */}
      {features.reminders !== false && <ReminderWatcher />}

      {/* Renders nothing. It exists so a message scheduled for 3:25 goes
          out at 3:25 rather than whenever the once-a-day server cron
          happens to fire. */}
      <ScheduleTicker />
    </div>
  );
}
