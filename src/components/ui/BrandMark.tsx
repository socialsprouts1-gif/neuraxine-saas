import Image from "next/image";

/**
 * The mark, wherever it appears — sidebar, both auth pages, the landing
 * footer.
 *
 * Takes the uploaded logo as a prop rather than reading it here, because
 * two of the four callers are client components and the value lives in the
 * database. Whoever renders on the server looks it up once and passes it
 * down; everything else falls back to the file shipped with the build,
 * which is also what a fresh deployment with no upload should show.
 */
export default function BrandMark({
  size = 32,
  src,
  alt = "Neura Chat",
  className = "",
  plain = false,
  letter,
}: {
  size?: number;
  /** An uploaded logo URL. Blank or absent uses the bundled mark. */
  src?: string | null;
  alt?: string;
  className?: string;
  /**
   * Draw the bundled mark bare, with no tile behind it.
   *
   * Only for a surface that is already dark. Everywhere else the tile is
   * what makes it legible.
   */
  plain?: boolean;
  /**
   * An agency's initial, drawn on a tile when it has no logo yet.
   *
   * Without it a white-label brand with no upload showed the platform's
   * own mark, which tells every one of its customers whose product it
   * really is. Leave it out for the platform's own brand.
   */
  letter?: string;
}) {
  const uploaded = src?.trim();
  const initial = letter?.trim().charAt(0).toUpperCase();

  if (!uploaded && initial) {
    return (
      <span
        className={`inline-grid place-items-center flex-shrink-0 bg-gradient-to-br from-accent to-accent2 text-[#FFFFFF] font-black leading-none ${className}`}
        style={{ width: size, height: size, borderRadius: size * 0.3, fontSize: size * 0.52 }}
        role="img"
        aria-label={alt}
      >
        {initial}
      </span>
    );
  }

  const source = uploaded || "/logo.svg";

  const image = (
    <Image
      src={source}
      alt={alt}
      width={size}
      height={size}
      priority
      // An uploaded PNG is rarely square and never the size it is rendered
      // at, so it is fitted rather than stretched.
      style={
        uploaded || plain
          ? { width: size, height: size, objectFit: "contain" }
          : { width: size * 0.74, height: size * 0.74, objectFit: "contain" }
      }
      // Supabase Storage serves these, and the loader would need every
      // project host allow-listed in next.config to optimise them.
      unoptimized={source.startsWith("http")}
      className="flex-shrink-0"
    />
  );

  // An uploaded logo is drawn as supplied — whoever uploaded it chose its
  // background, and putting it on a black tile would be overruling them.
  if (uploaded || plain) {
    return <span className={`inline-flex flex-shrink-0 ${className}`}>{image}</span>;
  }

  // The bundled mark is a silver stroke and a lime one, drawn for a dark
  // ground — which is why it is nearly invisible on the pale marketing
  // page and the login card. The tile is the same ink square the phone
  // icon already uses, so the mark looks the same in every place it
  // appears, and legible in all of them.
  return (
    <span
      className={`inline-grid place-items-center flex-shrink-0 bg-[#0D110D] ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
    >
      {image}
    </span>
  );
}
