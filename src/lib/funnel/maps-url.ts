// Pulls what we can from a full Google Maps URL. Pure, so it's unit-tested.
//   https://www.google.com/maps/place/Glow+Salon/@18.52,73.85,17z/data=…
//   https://www.google.com/maps/search/?api=1&query=Glow+Salon&query_place_id=ChIJ…
//   https://maps.google.com/?q=place_id:ChIJ…

export interface MapsUrlHint {
  placeId?: string;
  name?: string;
  query?: string;
  lat?: number;
  lng?: number;
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment.replace(/\+/g, " ")).trim();
  } catch {
    return segment.replace(/\+/g, " ").trim();
  }
}

export function parseMapsUrl(url: string): MapsUrlHint {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return {};
  }
  const hint: MapsUrlHint = {};

  const placeIdParam = u.searchParams.get("query_place_id") ?? u.searchParams.get("place_id");
  const q = u.searchParams.get("q") ?? u.searchParams.get("query");
  if (placeIdParam) hint.placeId = placeIdParam;
  if (q) {
    const m = q.match(/^place_id:(\S+)$/);
    if (m) hint.placeId = m[1];
    else hint.query = decode(q);
  }

  const place = u.pathname.match(/\/maps\/place\/([^/]+)/);
  if (place) hint.name = decode(place[1]);

  const at = u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) {
    hint.lat = Number(at[1]);
    hint.lng = Number(at[2]);
  }
  return hint;
}
