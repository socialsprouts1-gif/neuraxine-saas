"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { SidebarBrand, SidebarNav } from "./Sidebar";
import type { AppBrand } from "@/lib/app-brand";

/**
 * The navigation on a phone.
 *
 * The rail is 240px wide, which on a 390px screen left the actual page a
 * sliver — every card clipped, every heading cut off mid-word. So below the
 * lg breakpoint the rail is not rendered at all and this takes over: a
 * button in the top bar, and a drawer over the page.
 *
 * It closes on navigation, on Escape, and on a tap outside. A menu you have
 * to find the button again to dismiss is the thing people complain about.
 */
export default function MobileNav({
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
  // The drawer remembers the path it was opened on, and is open only while
  // that is still the path. Navigating therefore closes it with no effect
  // and no cascading render — including via the back button, which no
  // onClick handler ever sees.
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const pathname = usePathname();
  const open = openedAt !== null && openedAt === pathname;

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenedAt(null);
    };
    document.addEventListener("keydown", onKeyDown);

    // The page behind must not scroll under the drawer: on iOS that reads
    // as the drawer itself being broken.
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpenedAt(pathname)}
        aria-label="Open menu"
        aria-expanded={open}
        className="lg:hidden -ml-2 p-2.5 rounded-xl text-white/60 hover:text-white hover:bg-white/8 transition-colors"
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Through a portal to <body>, not rendered in place.
          A fixed element is positioned against the window only while no
          ancestor is a containing block for it — and a transform, a
          filter, a backdrop-filter or will-change anywhere above it makes
          one. This drawer is mounted from inside the top bar, several
          layers down a shell full of those, and "fixed inset-0" once
          resolved to the 64px header instead of the screen: a squashed
          strip with the page showing through it. Nothing in the CSS fixes
          that from inside, so it is rendered at the body instead, where
          the only thing above it is the document. */}
      {open &&
        createPortal(
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => setOpenedAt(null)}
            aria-hidden="true"
          />

          <aside
            // The same ink as the desktop rail, and rounded on the side
            // that faces the page. A drawer in the page's own surface
            // colour with a hairline down one edge is the old language;
            // this is the one the rest of the app now speaks.
            className="on-ink relative flex flex-col w-[17rem] max-w-[85vw] h-full rounded-r-[1.75rem] shadow-2xl animate-[slideIn_0.18s_ease-out] overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
          >
            <div className="relative">
              <SidebarBrand brand={brand} />
              <button
                type="button"
                onClick={() => setOpenedAt(null)}
                aria-label="Close menu"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 rounded-xl text-white/45 hover:text-white hover:bg-white/8 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <SidebarNav
              isPlatformAdmin={isPlatformAdmin}
              ownsBrand={ownsBrand}
              features={features}
              courierConnected={courierConnected}
              onNavigate={() => setOpenedAt(null)}
            />
          </aside>
        </div>,
        document.body
      )}
    </>
  );
}
