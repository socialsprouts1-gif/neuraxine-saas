// The payment-link reference for a funnel trial checkout. Pure, so the
// payments webhook can recognise one without loading the funnel.
//
// Razorpay caps reference_id at 40 characters: "fn-" + a 36-character uuid
// is 39, so it is never truncated into something that matches nothing.

const PREFIX = "fn-";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function funnelReference(checkoutId: string): string {
  return `${PREFIX}${checkoutId}`;
}

/** The guest_checkouts id inside a funnel reference, or null for anything else. */
export function checkoutIdFromReference(reference: string | null | undefined): string | null {
  const value = (reference ?? "").trim();
  if (!value.startsWith(PREFIX)) return null;
  const id = value.slice(PREFIX.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}
