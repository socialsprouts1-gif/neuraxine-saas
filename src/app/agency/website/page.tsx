import Link from "next/link";
import { ExternalLink, CreditCard, Palette } from "lucide-react";
import { requireAgency } from "@/lib/agency";
import { loadBrandWebsite } from "@/lib/site-content-server";
import { EDITOR_SECTIONS } from "@/lib/website-editor";
import type { LandingKey } from "@/lib/landing-content";
import { PageHeader, Card } from "@/components/ui/primitives";
import WebsiteEditor, { type EditorPart } from "@/components/website/WebsiteEditor";
import ColourPicker from "@/components/website/ColourPicker";
import { resetAgencyWebsitePart, saveAgencyColours, saveAgencyWebsitePart } from "./actions";

// The agency's own home page, every word of it, and its colours.
//
// Opens on what the page says right now. An agency that has changed
// nothing sees the platform's words with its own name already in them, so
// the first visit is reading and tweaking rather than a blank form.

export const dynamic = "force-dynamic";

export default async function AgencyWebsitePage() {
  const { brand } = await requireAgency();
  const site = await loadBrandWebsite(brand);

  const parts: EditorPart[] = EDITOR_SECTIONS.map((section) => ({
    section,
    value: (section.key === "hero"
      ? site.current.hero
      : site.current.landing[section.key as LandingKey]) as unknown as Record<string, unknown>,
    edited: site.edited.includes(section.key),
  }));

  const address = brand.domain ? `https://${brand.domain}` : `/b/${brand.slug}`;

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-4xl">
      <PageHeader
        title="Your website"
        subtitle="Change any word on your home page, hide what you don't need, and pick your colours."
        action={
          <a
            href={address}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary text-sm py-2 px-4 inline-flex items-center gap-2"
          >
            <ExternalLink className="w-4 h-4" />
            Open my website
          </a>
        }
      />

      <Card>
        <h2 className="font-semibold mb-1">Colours</h2>
        <p className="text-sm text-white/50 mb-5">Tap a colour. Your website and your panel change together.</p>
        <ColourPicker main={brand.accentHex} second={brand.accent2Hex ?? ""} save={saveAgencyColours} />
      </Card>

      <div className="grid sm:grid-cols-2 gap-3">
        <Link href="/agency/plans" className="glass-card p-4 flex items-start gap-3 hover:border-accent/30 transition-colors">
          <CreditCard className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
          <span>
            <span className="block text-sm font-semibold">Plans and prices</span>
            <span className="block text-xs text-white/50 mt-0.5">
              The plans on your pricing section. Add, change or remove them here.
            </span>
          </span>
        </Link>
        <Link href="/agency/brand" className="glass-card p-4 flex items-start gap-3 hover:border-accent/30 transition-colors">
          <Palette className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
          <span>
            <span className="block text-sm font-semibold">Name, logo and contact</span>
            <span className="block text-xs text-white/50 mt-0.5">
              Your brand name, logo, browser tab title, support email and WhatsApp.
            </span>
          </span>
        </Link>
      </div>

      <div>
        <h2 className="font-semibold mb-1">Home page, part by part</h2>
        <p className="text-sm text-white/50 mb-4">
          Open a part, change the words, press Save. It is live straight away.
        </p>
        <WebsiteEditor parts={parts} save={saveAgencyWebsitePart} reset={resetAgencyWebsitePart} />
      </div>
    </div>
  );
}
