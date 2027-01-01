import "server-only";

// Google Places API (New): Text Search to find the place id, then Place
// Details for the data we show. Field masks keep each call on the cheapest
// SKU that has what we need.

import { funnelEnv } from "./env.ts";
import type { PlacesOpeningHours } from "./hours.ts";
import { parseMapsUrl, type MapsUrlHint } from "./maps-url.ts";

const PLACES_BASE = "https://places.googleapis.com/v1";
const SEARCH_FIELDS = "places.id,places.displayName,places.formattedAddress";
const DETAILS_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "addressComponents",
  "primaryType",
  "primaryTypeDisplayName",
  "types",
  "rating",
  "userRatingCount",
  "regularOpeningHours",
  "websiteUri",
].join(",");

export interface BusinessData {
  placeId: string;
  name: string;
  category: string | null;
  segment: string;
  city: string | null;
  address: string | null;
  rating: number | null;
  reviewCount: number | null;
  hours: PlacesOpeningHours | null;
  website: string | null;
}

interface PlaceDetails {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  addressComponents?: Array<{ longText: string; types: string[] }>;
  primaryType?: string;
  primaryTypeDisplayName?: { text: string };
  types?: string[];
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: PlacesOpeningHours;
  websiteUri?: string;
}

// Google place types → our five target segments.
const SEGMENT_TYPES: Record<string, string[]> = {
  salon: ["beauty_salon", "hair_salon", "hair_care", "nail_salon", "spa", "barber_shop", "massage"],
  clinic: [
    "doctor",
    "dentist",
    "dental_clinic",
    "medical_clinic",
    "physiotherapist",
    "skin_care_clinic",
    "chiropractor",
    "medical_lab",
    "hospital",
  ],
  gym: ["gym", "fitness_center", "yoga_studio", "sports_club", "sports_coaching"],
  coaching: ["school", "educational_institution", "preschool", "university", "library"],
  real_estate: ["real_estate_agency"],
};

export function segmentFor(types: string[]): string {
  for (const [segment, list] of Object.entries(SEGMENT_TYPES)) {
    if (types.some((t) => list.includes(t))) return segment;
  }
  return "other";
}

function cityFrom(components: PlaceDetails["addressComponents"]): string | null {
  if (!components) return null;
  const pick = (type: string) => components.find((c) => c.types.includes(type))?.longText ?? null;
  return pick("locality") ?? pick("administrative_area_level_3") ?? pick("administrative_area_level_2");
}

async function placesFetch<T>(path: string, init: RequestInit, fieldMask: string): Promise<T> {
  const res = await fetch(`${PLACES_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": funnelEnv.placesApiKey(),
      "X-Goog-FieldMask": fieldMask,
      ...(init.headers ?? {}),
    },
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Places API ${path} failed (${res.status}): ${json?.error?.message ?? "unknown"}`);
  }
  return json as T;
}

async function textSearch(query: string, hint?: MapsUrlHint): Promise<string | null> {
  const body: Record<string, unknown> = { textQuery: query, regionCode: "IN", languageCode: "en", pageSize: 1 };
  if (hint?.lat !== undefined && hint?.lng !== undefined) {
    body.locationBias = {
      circle: { center: { latitude: hint.lat, longitude: hint.lng }, radius: 500 },
    };
  }
  const json = await placesFetch<{ places?: Array<{ id: string }> }>(
    "/places:searchText",
    { method: "POST", body: JSON.stringify(body) },
    SEARCH_FIELDS
  );
  return json.places?.[0]?.id ?? null;
}

export async function getPlaceDetails(placeId: string): Promise<BusinessData> {
  const d = await placesFetch<PlaceDetails>(
    `/places/${encodeURIComponent(placeId)}?languageCode=en&regionCode=IN`,
    { method: "GET" },
    DETAILS_FIELDS
  );
  return {
    placeId: d.id,
    name: d.displayName?.text ?? "your business",
    category: d.primaryTypeDisplayName?.text ?? null,
    segment: segmentFor([d.primaryType ?? "", ...(d.types ?? [])]),
    city: cityFrom(d.addressComponents),
    address: d.formattedAddress ?? null,
    rating: typeof d.rating === "number" ? d.rating : null,
    reviewCount: typeof d.userRatingCount === "number" ? d.userRatingCount : null,
    hours: d.regularOpeningHours ?? null,
    website: d.websiteUri ?? null,
  };
}

// Only these hosts are followed when expanding a short Maps link (no open redirects / SSRF).
const GOOGLE_HOST_RE = /^(?:maps\.app\.goo\.gl|goo\.gl|(?:www\.|maps\.)?google\.[a-z.]+)$/i;

/** Follows maps.app.goo.gl / goo.gl redirects to the full google.com/maps URL. */
export async function expandMapsUrl(url: string): Promise<string> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const host = new URL(current).hostname;
    if (!GOOGLE_HOST_RE.test(host)) throw new Error(`Refusing to follow non-Google host ${host}`);
    if (!/goo\.gl$/i.test(host)) return current; // already a full google.* URL
    const res = await fetch(current, { method: "GET", redirect: "manual" });
    const location = res.headers.get("location");
    if (!location) return current;
    current = new URL(location, current).toString();
  }
  return current;
}

/**
 * Finds the business from a Maps link or free text ("Glow Salon, Pune").
 * Returns null if Google has no match. Throws only on API/network errors.
 */
export async function resolveBusiness(input: {
  mapsUrl?: string | null;
  query?: string | null;
}): Promise<BusinessData | null> {
  if (input.mapsUrl) {
    const full = await expandMapsUrl(input.mapsUrl);
    const hint = parseMapsUrl(full);
    if (hint.placeId) return getPlaceDetails(hint.placeId);
    const q = hint.name ?? hint.query;
    if (q) {
      const id = await textSearch(q, hint);
      if (id) return getPlaceDetails(id);
    }
  }
  if (input.query) {
    const id = await textSearch(input.query);
    if (id) return getPlaceDetails(id);
  }
  return null;
}
