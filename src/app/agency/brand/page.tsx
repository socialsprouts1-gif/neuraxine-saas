import { requireAgency } from "@/lib/agency";
import { saveBrandLook } from "@/app/(admin)/admin/brand-actions";
import ActionForm, { Field } from "@/components/ui/ActionForm";
import { PageHeader, Card } from "@/components/ui/primitives";
import DomainCard from "./DomainCard";
import { domainStatus, selfServeDomains } from "@/lib/vercel-domains";

// The agency's name, logo, colour and address.

export const dynamic = "force-dynamic";

const ROOT_DOMAIN = process.env.PLATFORM_ROOT_DOMAIN ?? "";

export default async function AgencyBrandPage() {
  const { brand } = await requireAgency();

  const address = brand.domain ?? `${brand.slug}.${ROOT_DOMAIN || "your-domain.com"}`;

  // Whether the agency's own domain actually resolves here yet. Asked of
  // the hosting service rather than assumed from the row being filled in:
  // a domain can sit on a brand for a week with nobody having touched DNS.
  const domainLive = brand.domain ? (await domainStatus(brand.domain)).state === "live" : false;

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader
        title={`${brand.name}${brand.nameAccent}`}
        subtitle="Your name, logo, colour and web address. Your clients only ever see these."
      />

      <Card>
        <p className="text-xs text-white/45">Your address</p>
        <p className="text-sm font-mono text-white/80 break-all">{address}</p>
        <p className="text-[11px] text-white/35 mt-1.5 leading-relaxed">
          Send customers here. They see your name on everything, and never ours.
        </p>
        <a href={`/b/${brand.slug}`} className="inline-block text-[11px] text-accent-ink hover:underline mt-2">
          Preview it here →
        </a>
      </Card>

      <DomainCard
        brandId={brand.id}
        domain={brand.domain}
        live={domainLive}
        selfServe={selfServeDomains()}
      />

      <div className="max-w-2xl">
        <Card>
          <h2 className="font-semibold mb-1">How your brand looks</h2>
          <p className="text-sm text-white/50 mb-5">
            Changes go live at {address} straight away.
          </p>
          <ActionForm action={saveBrandLook} submitLabel="Save">
            <input type="hidden" name="id" value={brand.id} />
            <div className="space-y-4">
              <Field label="Name" name="name" defaultValue={brand.name} required />
              <Field
                label="Second half of the name"
                name="name_accent"
                defaultValue={brand.nameAccent}
                hint="Rendered in your colour, as in Acme·Chat. Leave blank for one word."
              />
              <Field
                label="Logo URL"
                name="logo_url"
                defaultValue={brand.logoUrl}
                placeholder="https://…/logo.svg"
                hint="Blank shows your name as text, never ours."
              />
              <Field
                label="Browser icon URL"
                name="favicon_url"
                defaultValue={brand.faviconUrl}
                placeholder="https://…/icon.png"
              />
              <Field
                label="Your colour"
                name="accent_hex"
                defaultValue={brand.accentHex}
                placeholder="#2F6BFF"
                hint="Easier: tap a colour on the Website page. Light and dark shades are worked out from it so text stays readable."
              />
              <Field
                label="Browser tab title"
                name="site_title"
                defaultValue={brand.siteTitle}
                placeholder="Acme Chat"
              />
              <Field
                label="One-line description"
                name="site_description"
                defaultValue={brand.siteDescription}
                hint="Shown when somebody shares your link."
              />
              <Field
                label="Support email"
                name="support_email"
                type="email"
                defaultValue={brand.supportEmail}
                hint="Yours, not ours. Blank means no support address is shown at all."
              />
              <Field
                label="Support WhatsApp"
                name="support_whatsapp"
                defaultValue={brand.supportWhatsapp}
                placeholder="+91 90000 00000"
              />
            </div>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
