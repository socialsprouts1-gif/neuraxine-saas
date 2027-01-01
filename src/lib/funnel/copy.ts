import { copyEn, type Copy } from "./copy.en.ts";

// Register new languages here (e.g. hi: copyHi). Unknown locales fall back to English.
const COPY: Record<string, Copy> = { en: copyEn };

export function copyFor(locale: string | null | undefined): Copy {
  return (locale && COPY[locale]) || copyEn;
}

export type { Copy, LeadFacts } from "./copy.en.ts";
