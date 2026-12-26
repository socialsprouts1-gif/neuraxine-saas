"use client";

import Image from "next/image";
import BrandMark from "@/components/ui/BrandMark";
import { DEFAULT_BRAND, brandName, type BrandContent } from "@/lib/site-content";

/**
 * The letter tile, for a reseller who has not uploaded a logo yet.
 *
 * Only ever drawn for somebody else's brand. The product's own mark is a
 * real file that ships with the build — this used to draw a hand-made N
 * for it too, so the public site and the app it signs you into carried
 * two different logos.
 */
function LetterMark({ letter }: { letter: string }) {
  return (
    <span className="text-[#FFFFFF] font-black leading-none" style={{ fontSize: "0.52em" }}>
      {letter}
    </span>
  );
}

/**
 * The logo and name, wherever they appear.
 *
 * Two marks used to be written out by hand — one in the navbar, one in the
 * footer — so a rename or a new logo meant editing both and hoping they
 * matched. An uploaded logo replaces the generated mark entirely; without
 * one, the gradient tile and wordmark stay exactly as they were.
 */
export default function BrandWordmark({
  brand = DEFAULT_BRAND,
  size = 32,
  className = "",
}: {
  brand?: BrandContent;
  size?: number;
  className?: string;
}) {
  // Whether this is the product's own brand or somebody reselling it.
  // The real mark is only right for the former; a reseller called Acme
  // gets their own initial until they upload something.
  const isOwnBrand =
    (brand.name || "").trim().toLowerCase() === DEFAULT_BRAND.name.trim().toLowerCase();

  return (
    <span className={`flex items-center gap-2 group ${className}`}>
      {brand.logoUrl ? (
        <Image
          src={brand.logoUrl}
          alt={brandName(brand)}
          // Sized for the widest a logo is likely to be, then constrained
          // by the style below. Next needs numbers here; what is rendered
          // is what the style says.
          width={size * 4}
          height={size}
          // Height-locked, width free. Forcing an uploaded file into a
          // square letterboxed every wide lockup — a logo with the name in
          // it came out a few pixels tall inside a box of empty space, and
          // looked nothing like the file that was uploaded.
          className="object-contain object-left"
          style={{ height: size, width: "auto", maxWidth: size * 5 }}
          unoptimized
        />
      ) : isOwnBrand ? (
        // The same file the app, the login screen and the phone icon all
        // use, so the mark somebody sees before signing up is the mark
        // they see afterwards.
        <BrandMark size={size} alt={brandName(brand)} />
      ) : (
        <span
          className="bg-gradient-to-br from-accent to-accent2 flex items-center justify-center transition-shadow shrink-0"
          style={{
            width: size,
            height: size,
            // A superellipse corner rather than a fixed radius, so the mark
            // keeps its proportions at 28px in a navbar and 34px in a footer.
            borderRadius: size * 0.3,
            boxShadow: "var(--btn-glow)",
          }}
        >
          <LetterMark letter={(brand.name || "N").trim().charAt(0).toUpperCase()} />
        </span>
      )}

      <span className="font-extrabold text-[1.35rem] tracking-[-0.02em] whitespace-nowrap">
        {brand.name}
        {brand.nameAccent && (
          <>
            {" "}
            <span className="gradient-text-green">{brand.nameAccent}</span>
          </>
        )}
      </span>
    </span>
  );
}
