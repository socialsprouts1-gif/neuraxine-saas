import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  buildSiteContent,
  DEFAULT_SITE_CONTENT,
  type HeroContent,
  type SiteContent,
} from "@/lib/site-content";
import {
  buildLanding,
  cleanSection,
  landingForBrand,
  swapPlatformName,
  type LandingContent,
} from "@/lib/landing-content";
import { currentBrand } from "@/lib/brand-server";
import { wordmark, type BrandIdentity } from "@/lib/brand";
import {
  buildPricingTiers,
  DEFAULT_TIERS,
  type PlanRow,
  type PricingTier,
} from "@/lib/pricing";

/** Matches the default in public.trial_days(). */
import { DEFAULT_TRIAL_DAYS } from "@/lib/trial";

/**
 * The site content exactly as it is stored, with no brand over it.
 *
 * Only the admin editor wants this. Everything else wants what the
 * visitor should actually see, which is loadSiteContent below.
 */
export async function loadSiteContentRaw(): Promise<SiteContent> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.from("site_content").select("key, value");
    if (error || !data) return DEFAULT_SITE_CONTENT;
    return buildSiteContent(data);
  } catch {
    return DEFAULT_SITE_CONTENT;
  }
}

/** Which parts of the platform's site have been saved at least once. */
export async function loadSiteContentKeys(): Promise<string[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.from("site_content").select("key");
    if (error || !data) return [];
    return data.map((row) => row.key);
  } catch {
    return [];
  }
}

/**
 * The content this visitor should see, with the agency's brand over it.
 *
 * The overlay is applied here, in the one function every page already
 * calls, rather than at each of the seven call sites. A white label that
 * has to be remembered page by page is a white label that shows the
 * platform's logo on the eighth page somebody adds — and the person who
 * finds that is the agency's customer.
 *
 * Never throws and never returns nothing. The marketing site is the first
 * thing anyone sees, and a database that is unreachable, unmigrated or empty
 * has to render it exactly as before rather than showing a blank page — so
 * every failure here falls through to the defaults.
 */
export async function loadSiteContent(): Promise<SiteContent> {
  const [content, brand] = await Promise.all([loadSiteContentRaw(), currentBrand()]);
  if (!brand) return content;
  const rows = await loadBrandRows(brand.id);
  return withBrand(content, brand, rows);
}

/** The words an agency has saved for its own site. Empty on any failure. */
async function loadBrandRows(brandId: string): Promise<Array<{ key: string; value: unknown }>> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("brand_site_content")
      .select("key, value")
      .eq("brand_id", brandId);
    // Including the table not existing yet, before update 51 is run: the
    // agency's site then shows the platform's words in its own name.
    if (error || !data) return [];
    return data;
  } catch {
    return [];
  }
}

/** The agency's name as it reads in a sentence: "Acme Chat", not "AcmeChat". */
export function spokenName(brand: Pick<BrandIdentity, "name" | "nameAccent">): string {
  return [brand.name, brand.nameAccent].map((part) => part.trim()).filter(Boolean).join(" ");
}

/**
 * The starting point of an agency's site: the platform's words with the
 * agency's name in them and the platform-only parts taken out.
 *
 * What "Back to original" in the agency's editor goes back to.
 */
export function brandBaseContent(
  content: SiteContent,
  brand: Pick<BrandIdentity, "name" | "nameAccent">
): { hero: HeroContent; landing: LandingContent } {
  const name = spokenName(brand) || brand.name;
  return {
    hero: swapPlatformName(content.hero, name),
    landing: landingForBrand(content.landing, name),
  };
}

/**
 * Everything the agency's Website editor shows: what the site says now,
 * and what each part goes back to.
 */
export async function loadBrandWebsite(
  brand: Pick<BrandIdentity, "id" | "name" | "nameAccent">
): Promise<{
  base: { hero: HeroContent; landing: LandingContent };
  current: { hero: HeroContent; landing: LandingContent };
  edited: string[];
}> {
  const [platform, rows] = await Promise.all([loadSiteContentRaw(), loadBrandRows(brand.id)]);
  const base = brandBaseContent(platform, brand);
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  return {
    base,
    current: {
      hero: byKey.has("hero") ? cleanSection("hero", base.hero, byKey.get("hero")) : base.hero,
      landing: buildLanding(rows, base.landing),
    },
    edited: rows.map((row) => row.key),
  };
}

/**
 * The platform's content wearing the agency's name.
 *
 * What is replaced and what is kept is the whole question. Replaced:
 * anything that identifies the platform — the name, the logo, the icon,
 * the tab title. Kept: the words about what the product does, which are
 * true whoever is selling it.
 *
 * The contact details are replaced even when the agency has left them
 * empty, and that is deliberate: falling back to the platform's own
 * WhatsApp number would put the agency's customers through to the
 * platform owner, which is the one failure a white label must not have.
 */
function withBrand(
  content: SiteContent,
  brand: BrandIdentity,
  rows: Array<{ key: string; value: unknown }> = []
): SiteContent {
  const base = brandBaseContent(content, brand);
  const heroRow = rows.find((row) => row.key === "hero");
  return {
    ...content,
    hero: heroRow ? cleanSection("hero", base.hero, heroRow.value) : base.hero,
    landing: buildLanding(rows, base.landing),
    brand: {
      ...content.brand,
      name: brand.name,
      nameAccent: brand.nameAccent,
      // Empty renders the wordmark, which is the right fallback: an
      // agency with no logo yet gets its own name, never the platform's
      // logo.
      logoUrl: brand.logoUrl,
      faviconUrl: brand.faviconUrl,
      siteTitle: brand.siteTitle || wordmark(brand),
      siteDescription: brand.siteDescription || content.brand.siteDescription,
      whatsappNumber: brand.supportWhatsapp,
      demoUrl: "",
    },
  };
}

/**
 * The live price list, and how long a new workspace gets for free.
 *
 * Same contract as loadSiteContent: never throws, never returns nothing.
 * A database that has not run the pricing migration still renders the real
 * catalogue, because the fallback is the catalogue rather than a placeholder.
 */
export async function loadPricing(): Promise<{ tiers: PricingTier[]; trialDays: number }> {
  try {
    const supabase = await createClient();
    const [plans, settings, brand] = await Promise.all([
      supabase.from("plans").select("*").eq("is_active", true).order("sort_order"),
      supabase.from("platform_settings").select("value").eq("key", "billing").maybeSingle(),
      currentBrand(),
    ]);

    // On an agency's own address, the agency's prices; everywhere else the
    // platform's. Filtered here so it works before the agency update too.
    const brandId = brand?.id ?? null;
    const mine = plans.error
      ? null
      : ((plans.data ?? []) as Array<PlanRow & { brand_id?: string | null }>).filter(
          (plan) => (plan.brand_id ?? null) === brandId
        );

    const trial = (settings.data?.value as { trial_days?: number } | null)?.trial_days;
    return {
      // An agency with no plans yet shows none rather than the platform's.
      tiers: brandId && mine && mine.length === 0 ? [] : buildPricingTiers(mine),
      trialDays: typeof trial === "number" && trial > 0 ? trial : DEFAULT_TRIAL_DAYS,
    };
  } catch {
    return { tiers: DEFAULT_TIERS, trialDays: DEFAULT_TRIAL_DAYS };
  }
}
