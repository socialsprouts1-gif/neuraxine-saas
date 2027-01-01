import type { ReactNode } from "react";
import { loadSiteContent } from "@/lib/site-content-server";
import { AuthBrandProvider } from "@/components/AuthBrand";
import { currentBrand } from "@/lib/brand-server";

// Reads the brand once for both auth pages.
//
// They are client components, so this is the only place that can look
// it up for them.

export default async function AuthLayout({ children }: { children: ReactNode }) {
  // currentBrand is cached for the request, so this is not a second lookup.
  const [{ brand }, agency] = await Promise.all([loadSiteContent(), currentBrand()]);

  return (
    <AuthBrandProvider
      value={{
        name: brand.name,
        nameAccent: brand.nameAccent,
        logoUrl: brand.logoUrl,
        agency: Boolean(agency),
      }}
    >
      {children}
    </AuthBrandProvider>
  );
}
