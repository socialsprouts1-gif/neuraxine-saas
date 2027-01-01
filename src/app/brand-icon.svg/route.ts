import { NextResponse } from "next/server";
import { currentBrand } from "@/lib/brand-server";
import { letterIconSvg } from "@/lib/brand";

// The tab and home-screen icon on an agency's domain when the agency has
// uploaded neither a favicon nor a logo: its first letter in its colour.
// Anywhere else it is the platform's own icon.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const brand = await currentBrand();
  if (!brand) return NextResponse.redirect(new URL("/icon.svg", request.url));
  return new NextResponse(letterIconSvg(brand.name, brand.accentHex), {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      // Short, so a newly saved colour shows up within the hour.
      "cache-control": "public, max-age=3600",
    },
  });
}
