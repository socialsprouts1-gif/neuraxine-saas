import Link from "next/link";
import BrandWordmark from "./BrandWordmark";
import { DEFAULT_BRAND, brandName, type BrandContent } from "@/lib/site-content";
import { ArrowRight } from "lucide-react";
import { DEFAULT_TRIAL_DAYS } from "@/lib/trial";
import { DEFAULT_LANDING, splitLinks, withDays, type FooterContent } from "@/lib/landing-content";
import { whatsappHref } from "@/lib/whatsapp-link";

// Tailwind only ships classes it can see written out, so the grid width
// for each possible number of link columns is spelled here in full.
const GRID: Record<number, string> = {
  0: "md:grid-cols-2",
  1: "md:grid-cols-3",
  2: "md:grid-cols-4",
  3: "md:grid-cols-5",
  4: "md:grid-cols-6",
};

export default function Footer({
  brand = DEFAULT_BRAND,
  trialDays = DEFAULT_TRIAL_DAYS,
  content = DEFAULT_LANDING.footer,
}: {
  brand?: BrandContent;
  trialDays?: number;
  content?: FooterContent;
}) {
  const columns = content.columns
    .filter((column) => column.title.trim() || column.links.trim())
    .slice(0, 4);
  const socials = splitLinks(content.socials).filter((link) => link.href !== "#");
  const demoHref = whatsappHref(
    brand.whatsappNumber,
    `Hi! I'd like a demo of ${brandName(brand)}.`
  );

  return (
    <footer className="relative border-t border-white/8 pt-20 pb-10 overflow-hidden">
      {/* Background */}
      <div className="absolute inset-0 bg-gradient-to-t from-[var(--surface-1)] to-transparent" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top CTA Banner */}
        <div
          className="glass-card p-10 mb-16 text-center relative overflow-hidden"
          style={{ borderColor: "rgba(124,58,237,0.15)" }}
        >
          <div className="absolute inset-0 bg-gradient-to-r from-accent/5 via-transparent to-accent2/5" />
          <div className="relative">
            <h3 className="text-3xl md:text-4xl font-bold mb-3">
              {content.ctaTitle}{" "}
              <span className="gradient-text-green">{content.ctaTitleAccent}</span>
            </h3>
            {content.ctaText && (
              <p className="text-white/60 mb-8 max-w-lg mx-auto">{content.ctaText}</p>
            )}
            <div className="flex flex-wrap gap-4 justify-center">
              {content.ctaButton.trim() && (
                <Link href="/auth/register" data-track="footer:trial" className="btn-primary px-8 py-3.5">
                  {withDays(content.ctaButton, trialDays)}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              )}
              {demoHref && content.ctaSecondButton.trim() && (
                <a
                  href={demoHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary px-8 py-3.5"
                >
                  {content.ctaSecondButton}
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Main footer grid */}
        <div className={`grid grid-cols-2 ${GRID[columns.length]} gap-8 mb-12`}>
          {/* Brand */}
          <div className="col-span-2">
            <Link href="/" className="inline-block mb-4">
              <BrandWordmark brand={brand} size={34} />
            </Link>
            {content.tagline && (
              <p className="text-sm text-white/50 leading-relaxed mb-6 max-w-xs">{content.tagline}</p>
            )}

            {/* Only the profiles somebody has actually given an address
                for. An icon that goes nowhere is worse than no icon. */}
            {socials.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-6">
                {socials.map((link, i) => (
                  <a
                    key={`${i}-${link.href}`}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-white/60 hover:border-accent/30 hover:bg-accent/5 hover:text-accent-ink transition-all"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Links */}
          {columns.map((column, i) => (
            <div key={`${i}-${column.title}`}>
              <h4 className="text-sm font-semibold mb-4 text-white">{column.title}</h4>
              <ul className="space-y-2.5">
                {splitLinks(column.links).map((link, j) => (
                  <li key={`${j}-${link.label}`}>
                    <a
                      href={link.href}
                      className="text-sm text-white/50 hover:text-accent-ink transition-colors"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="border-t border-white/8 pt-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-white/40">
            © {new Date().getFullYear()} {brandName(brand)}. All rights reserved.
          </p>
          {/* Real destinations, not placeholders: Meta will not let an app go
              live without a working Privacy Policy URL, and a reviewer does
              click these. */}
          <div className="flex gap-6">
            {[
              { label: "Privacy Policy", href: "/privacy" },
              { label: "Terms of Service", href: "/terms" },
              { label: "Data Deletion", href: "/data-deletion" },
            ].map(({ label, href }) => (
              <Link
                key={href}
                href={href}
                className="text-xs text-white/40 hover:text-white/60 transition-colors"
              >
                {label}
              </Link>
            ))}
          </div>
          {content.statusText.trim() ? (
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />
              <span className="text-xs text-white/40">{content.statusText}</span>
            </div>
          ) : (
            <span />
          )}
        </div>
      </div>
    </footer>
  );
}
