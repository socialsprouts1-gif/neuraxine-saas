"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "neura-theme";

/**
 * Runs before first paint, injected as a blocking inline script.
 *
 * Reading localStorage in an effect would mean the dark default paints first
 * and then snaps to light, which is worse than having no toggle at all.
 * Kept as a string so it can be inlined verbatim, and wrapped in try/catch
 * because storage access throws outright in some privacy modes.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY
)});if(!t){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.setAttribute("data-theme",t);}catch(e){document.documentElement.setAttribute("data-theme","light");}})()`;

export function readTheme(): Theme {
  // Light is the product's own look now, so it is what the server and a
  // browser with no preference both assume. Dark is the alternative, not
  // the default it used to be.
  if (typeof document === "undefined") return "light";
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

/**
 * The data-theme attribute, watched.
 *
 * The attribute is the single source of truth — the blocking script sets
 * it before first paint and the toggle rewrites it — so anything that
 * changes it, including another tab writing storage, is picked up here.
 */
function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

/**
 * Current theme, kept in sync with whatever the toggle last wrote.
 *
 * useSyncExternalStore rather than an effect that calls setState. The
 * theme is a value that lives outside React — in a DOM attribute set by
 * a script that runs before React exists — which is exactly what this
 * hook is for. The effect version had to set state on mount to pick the
 * real value up, which React 19 reports as a cascading render, and it
 * read the wrong value for one commit on every single page.
 */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, serverTheme);
}

/**
 * What the server renders with, and the client's first commit matches.
 *
 * The server cannot know which theme the browser chose. Returning the
 * light default here and the real attribute from readTheme is how this
 * hook is meant to be used: React renders the server value during
 * hydration and swaps in the real one immediately after, with no
 * mismatch warning and no setState.
 */
function serverTheme(): Theme {
  return "light";
}

/**
 * The same value, but null until hydration has happened.
 *
 * For the toggle itself, which draws a moon or a sun. Rendering either
 * one from the server default means showing the wrong icon for a frame
 * on half of all page loads; null lets it hold the space instead.
 */
function useThemeOnceMounted(): Theme | null {
  return useSyncExternalStore(subscribe, readTheme, () => null);
}

export default function ThemeToggle() {
  const theme = useThemeOnceMounted();

  const flip = () => {
    const next: Theme = readTheme() === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private mode. The theme still applies for this page view.
    }
  };

  return (
    <button
      type="button"
      onClick={flip}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      className="w-9 h-9 rounded-full border border-white/12 bg-white/4 hover:bg-white/8 hover:border-white/25 transition-colors flex items-center justify-center text-white/60 hover:text-white"
    >
      {theme === null ? (
        <span className="w-4 h-4" />
      ) : theme === "light" ? (
        <Moon className="w-4 h-4" />
      ) : (
        <Sun className="w-4 h-4" />
      )}
    </button>
  );
}
