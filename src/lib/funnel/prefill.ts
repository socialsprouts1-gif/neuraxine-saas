// Parses the first message a lead sends from a wa.me link. Our links prefill
// text like:
//   "Get my free report REF-AB12 https://maps.app.goo.gl/xyz"
//   "Get my free report QR-PUNE01"
//   "Get my free report IG-SALON"
// Codes: REF (referral), QR, IG (Instagram keyword), SALES (sales-team form).

import type { FunnelEntryPoint } from "./types.ts";

const CODE_RE = /\b(REF|QR|IG|SALES)-([A-Z0-9]{2,32})\b/i;
const MAPS_URL_RE =
  /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)[^\s]*/i;

const CODE_ENTRY: Record<string, FunnelEntryPoint> = {
  REF: "referral",
  QR: "qr",
  IG: "instagram",
  SALES: "sales",
};

// Boilerplate our own links prefill, stripped before treating the rest as a business query.
const BOILERPLATE_RE =
  /\b(hi|hello|hey|namaste|get my free report|get my report|free report|my report|report|please)\b[,.!:]*/gi;

export interface ParsedPrefill {
  entryPoint: FunnelEntryPoint | null;
  refCode: string | null;
  mapsUrl: string | null;
  /** Leftover text that may be "business name, city". Null when too short to search. */
  query: string | null;
}

export function parsePrefill(text: string | null | undefined): ParsedPrefill {
  const raw = (text ?? "").trim();

  const code = raw.match(CODE_RE);
  const maps = raw.match(MAPS_URL_RE);

  let rest = raw;
  if (code) rest = rest.replace(code[0], " ");
  if (maps) rest = rest.replace(maps[0], " ");
  rest = rest.replace(BOILERPLATE_RE, " ").replace(/\s+/g, " ").trim();
  rest = rest.replace(/^[,.:;\-–\s]+|[,.:;\-–\s]+$/g, "");

  return {
    entryPoint: code ? CODE_ENTRY[code[1].toUpperCase()] : null,
    refCode: code ? `${code[1].toUpperCase()}-${code[2].toUpperCase()}` : null,
    mapsUrl: maps ? maps[0].replace(/[),.]+$/, "") : null,
    query: rest.length >= 3 ? rest : null,
  };
}

/** True if the text contains anything we could look up on Google Maps. */
export function hasBusinessHint(p: ParsedPrefill): boolean {
  return Boolean(p.mapsUrl || p.query);
}
