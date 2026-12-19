import "server-only";

// Funnel env access in one place, so a missing variable fails loudly with its name.
//
// WhatsApp credentials and Razorpay keys are NOT here: the funnel sends through
// an ordinary waba_connections row (so every chat lands in the platform
// workspace's inbox) and charges through the platform gateway
// (platform_settings.platform_payment_org), exactly as plan checkout does.

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing env var ${name} (see .env.local.example)`);
  return value;
}

export const funnelEnv = {
  /**
   * waba_connections.id of the sales number. Its workspace is where leads,
   * conversations and the team's replies live. Unset = funnel off.
   */
  connectionId: () => process.env.FUNNEL_CONNECTION_ID?.trim() || null,
  /** Slug of the plan the ₹100 trial is for, e.g. the ₹5,000/year launch plan. */
  planSlug: () => required("FUNNEL_PLAN_SLUG"),
  placesApiKey: () => required("GOOGLE_PLACES_API_KEY"),
  siteUrl: () =>
    (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://neurachat.in").replace(/\/+$/, ""),
  /** Comma-separated origins allowed to POST the opt-in form (e.g. https://neurachat.in). */
  allowedOrigins: () =>
    (process.env.FUNNEL_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
};
