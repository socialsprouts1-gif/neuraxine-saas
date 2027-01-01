"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Search } from "lucide-react";
import { NAV_LINKS } from "./Sidebar";
import { allDestinations, rankLinks } from "@/lib/nav-search";

// Jump to any screen by typing part of its name.
//
// The rail is thirty-odd destinations deep once the sub-items count, and
// that is the right size for a product that does this much — but finding
// one of them by reading four groups is the wrong way to spend the
// second after you have decided where you are going.
//
// Opened with ⌘K, or by the button in the rail for everybody who has
// never pressed ⌘K in their life.

export default function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // The rail plus the screens that live inside a section, built once:
  // the rail's own list is fixed for the life of the page.
  const destinations = useMemo(() => allDestinations(NAV_LINKS), []);
  const results = useMemo(() => rankLinks(destinations, query), [destinations, query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
        setQuery("");
        setCursor(0);
      }
      if (event.key === "Escape") setOpen(false);
    };

    // The button in the rail is in another component, so it says so by
    // dispatching an event rather than by lifting all of this into a
    // context nothing else would use.
    const onAsked = () => {
      setOpen(true);
      setQuery("");
      setCursor(0);
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("neura:open-search", onAsked);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("neura:open-search", onAsked);
    };
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-[2px] flex items-start justify-center p-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Go to a screen"
      onClick={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div className="glass-card w-full max-w-lg overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/8">
          <Search className="w-4 h-4 text-white/35 flex-shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setCursor((at) => Math.min(at + 1, results.length - 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setCursor((at) => Math.max(at - 1, 0));
              }
              if (event.key === "Enter" && results[cursor]) {
                event.preventDefault();
                go(results[cursor].href);
              }
            }}
            placeholder="Go to…"
            aria-label="Go to a screen"
            className="flex-1 bg-transparent text-[15px] text-white placeholder-white/30 focus:outline-none"
          />
          <kbd className="text-[11px] font-semibold text-white/30 border border-white/12 rounded-md px-1.5 py-0.5">
            esc
          </kbd>
        </div>

        {results.length === 0 ? (
          <p className="px-4 py-6 text-sm text-white/40 text-center">
            Nothing here is called “{query.trim()}”.
          </p>
        ) : (
          <ul className="py-1.5 max-h-[55vh] overflow-y-auto">
            {results.map((link, index) => (
              <li key={`${link.href}-${link.label}`}>
                <button
                  type="button"
                  onMouseEnter={() => setCursor(index)}
                  onClick={() => go(link.href)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                    index === cursor ? "bg-accent/12" : "hover:bg-white/4"
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">
                      {link.parent && <span className="text-white/40">{link.parent} · </span>}
                      {link.label}
                    </span>
                    <span className="block text-[12px] text-white/35 truncate">{link.group}</span>
                  </span>
                  {index === cursor && (
                    <CornerDownLeft className="w-3.5 h-3.5 text-white/30 flex-shrink-0" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Which key to print. Read through useSyncExternalStore rather than set
 * in an effect: the server cannot know, and this is the pattern that
 * renders the server's guess and then corrects it without a hydration
 * complaint or a state write on mount.
 */
const NO_CHANGES = () => () => {};
const onThisMachine = () => /mac/i.test(navigator.userAgent);
const onTheServer = () => true;

/** The button in the rail, for anybody who has never pressed ⌘K. */
export function CommandPaletteButton() {
  const mac = useSyncExternalStore(NO_CHANGES, onThisMachine, onTheServer);

  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("neura:open-search"))}
      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border border-white/10 bg-white/4 text-sm text-white/45 hover:text-white/75 hover:border-white/20 transition-colors"
    >
      <Search className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
      <span className="flex-1 text-left">Go to…</span>
      {/* A shortcut hint means nothing on a touchscreen, so phones go without. */}
      <kbd className="hidden sm:inline text-[11px] font-semibold text-white/30 border border-white/12 rounded-md px-1.5 py-0.5">
        {mac ? "⌘K" : "Ctrl K"}
      </kbd>
    </button>
  );
}
