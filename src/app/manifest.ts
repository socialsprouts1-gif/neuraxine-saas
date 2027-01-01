import type { MetadataRoute } from "next";
import { currentBrand } from "@/lib/brand-server";

// What a phone needs to treat this as an app.
//
// `display: standalone` is the whole point: installed, it opens without
// a browser bar, which is the difference between "a bookmark" and "an
// app" to everybody who is not a developer.
//
// start_url is the dashboard rather than the marketing page. Somebody
// who installed this already decided; opening them on a page selling it
// to them is a small insult every single morning.
//
// The dashboard is /overview. This used to say /dashboard, the old demo
// page, which only redirects there — one wasted round trip on every
// launch. `id` keeps the old value on purpose: it is what the browser uses
// to recognise an install it already has, so phones that installed it
// then pick this up as an update to the same app rather than a new one.
//
// Colours match the top bar, so the phone's status bar reads as part of
// the app rather than a stripe above it. The background is the icon's
// own backdrop, which is what the splash screen shows behind it.

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  // On an agency's address the installed app carries the agency's name.
  // Reading the brand makes this file answer per request instead of once
  // at build time, which is the point: one build serves every brand.
  const brand = await currentBrand();
  const name = brand ? [brand.name, brand.nameAccent].filter(Boolean).join(" ") : "";

  return {
    name: name || "Neura Chat — WhatsApp & Instagram automation",
    short_name: name || "Neura Chat",
    description:
      "Answer WhatsApp and Instagram automatically. Chatbots, an AI assistant, a shared inbox and campaigns, in one place.",
    id: "/dashboard",
    start_url: "/overview",
    scope: "/",
    display: "standalone",
    // Not locked. A tablet or a folded-out phone held sideways is a
    // perfectly good way to read an inbox, and Android 16 ignores the
    // lock on large screens anyway.
    orientation: "any",
    background_color: "#0A0A0F",
    theme_color: "#FDFDFD",
    lang: "en",
    categories: ["business", "productivity"],
    icons: brand
      ? [
          // The agency's own picture, or its letter icon. Sized "any"
          // because an uploaded image can be any size.
          {
            src: brand.faviconUrl || brand.logoUrl || "/brand-icon.svg",
            sizes: "any",
            purpose: "any",
          },
        ]
      : [
          {
            src: "/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          // Android crops this one into whatever shape the launcher uses, so
          // it carries the padding the others do not.
          {
            src: "/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
    shortcuts: [
      { name: "Inbox", url: "/inbox", description: "Your conversations" },
      {
        name: "Instagram",
        url: "/instagram",
        description: "Comment and DM automations",
      },
      { name: "Dashboard", url: "/overview", description: "Today at a glance" },
    ],
  };
}
