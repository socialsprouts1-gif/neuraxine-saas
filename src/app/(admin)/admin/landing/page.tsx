import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/org";
import { loadSiteContentKeys, loadSiteContentRaw } from "@/lib/site-content-server";
import { EDITOR_SECTIONS } from "@/lib/website-editor";
import type { LandingKey } from "@/lib/landing-content";
import WebsiteEditor, { type EditorPart } from "@/components/website/WebsiteEditor";
import { resetSiteSection, saveSiteSection } from "../actions";
import { PageHeader, Card } from "@/components/ui/primitives";
import BrandEditor from "./BrandEditor";
import HeroEditor from "./HeroEditor";

export default async function AdminLandingPage() {
  await requirePlatformAdmin();
  const [content, saved] = await Promise.all([loadSiteContentRaw(), loadSiteContentKeys()]);

  // The hero has its own fuller editor above; everything else is here.
  const parts: EditorPart[] = EDITOR_SECTIONS.filter((section) => section.key !== "hero").map(
    (section) => ({
      section,
      value: content.landing[section.key as LandingKey] as unknown as Record<string, unknown>,
      edited: saved.includes(section.key),
    })
  );

  return (
    <div className="p-6 md:p-8 max-w-4xl">
      <PageHeader
        title="Landing page"
        subtitle="The public site's words and brand, editable without a deploy."
        action={
          <Link href="/" target="_blank" className="btn-secondary text-sm">
            View site
          </Link>
        }
      />

      <div className="space-y-6">
        <BrandEditor initial={content.brand} />
        <HeroEditor initial={content.hero} />

        <Card>
          <h2 className="font-semibold mb-1">The rest of the page</h2>
          <p className="text-sm text-white/50 leading-relaxed mb-4">
            Every part below the headline. Agencies start from these words, with their own name
            in place of yours, and change them in their own Website page.
          </p>
          <WebsiteEditor parts={parts} save={saveSiteSection} reset={resetSiteSection} />
        </Card>
      </div>

      <p className="text-xs text-white/35 mt-6 max-w-2xl leading-relaxed">
        Saving writes one row per section and rebuilds the public page. Anything you have not
        edited falls back to what is in the code, so an empty table renders the site exactly as
        it is now.
      </p>
    </div>
  );
}
