// Row shapes for the funnel tables (supabase/migrations/20261210090000_funnel.sql).
// Pure types, so the state machine and message builders can import them
// without pulling in server-only modules.

export type FunnelStage =
  | "new"
  | "report_sent"
  | "report_seen"
  | "pitched"
  | "demo_tried"
  | "priced"
  | "link_sent"
  | "paid"
  | "payment_failed"
  | "onboarding"
  | "human"
  | "stopped";

export type FunnelEntryPoint =
  | "ctwa"
  | "form"
  | "qr"
  | "instagram"
  | "sales"
  | "referral"
  | "direct";

/** Places "regularOpeningHours", stored as-is. */
export type FunnelHours = Record<string, unknown>;

export type FunnelLeadRow = {
  id: string;
  /** The platform workspace the sales number belongs to. */
  org_id: string;
  /** The lead's contact in that workspace: opt-out and the chat live there. */
  contact_id: string;
  wa_phone: string;
  place_id: string | null;
  business_name: string | null;
  category: string | null;
  segment: string | null;
  city: string | null;
  address: string | null;
  rating: number | null;
  review_count: number | null;
  hours: FunnelHours | null;
  website: string | null;
  /** How consent was given: "inbound" (they messaged us) or the form version. */
  opt_in_source: string | null;
  opt_in_text: string | null;
  opt_in_at: string | null;
  opt_in_ip: string | null;
  entry_point: FunnelEntryPoint | null;
  ref_code: string | null;
  ctwa_referral: Record<string, unknown> | null;
  stage: FunnelStage;
  /** What a free-text reply is expected to be, e.g. "business". */
  awaiting: string | null;
  lookup_attempts: number;
  locale: string;
  /** End of the CTWA free entry window, if they came from a click-to-WhatsApp ad. */
  free_window_until: string | null;
  followups_paused: boolean;
  assigned_rep: string | null;
  /** The ₹100 trial checkout (guest_checkouts.id) currently offered. */
  checkout_id: string | null;
  checkout_url: string | null;
  checkout_expires_at: string | null;
  link_opened_at: string | null;
  failure_notified_at: string | null;
  created_at: string;
  updated_at: string;
};

export type FunnelAssetRow = {
  id: string;
  lead_id: string;
  kind: "report" | "mockup" | "video";
  url: string | null;
  storage_path: string | null;
  status: "pending" | "ready" | "failed";
  error: string | null;
  created_at: string;
};

export type FunnelFollowupStep = "F1" | "F2" | "F3" | "LINK_NUDGE" | "TRIAL_RENEWAL";

export type FunnelFollowupRow = {
  id: string;
  lead_id: string;
  step: FunnelFollowupStep;
  due_at: string;
  template_name: string | null;
  sent_at: string | null;
  cancelled: boolean;
  created_at: string;
};
