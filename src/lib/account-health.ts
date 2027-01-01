// The account health checklist: everything Meta checks before a
// business's messages go out, as a list the business can work through
// on its own.
//
// Pure. The facts are gathered from Meta by account-health-server.ts and
// stored on the number (waba_connections.health), so the Numbers page and
// the admin view read a snapshot instead of asking Meta on every visit.
// Every value Meta sends is optional here: a field Meta did not return,
// or that this login may not read, becomes "couldn't check", never a
// false alarm.

export type HealthState = "done" | "todo" | "waiting" | "blocked" | "unknown";

export interface HealthItem {
  key: string;
  label: string;
  state: HealthState;
  /** What is true now, in plain words. */
  says: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
  link?: { label: string; href: string };
}

export interface TemplateCounts {
  approved: number;
  pending: number;
  rejected: number;
  /** Pending for more than two days: Meta usually decides within one. */
  stuck: number;
}

export interface HealthFacts {
  checkedAt: string;
  /** Whether the saved Meta login could read the number at all. */
  reachable: boolean;
  /** Why not, in the words shown on the number's card. */
  reachProblem?: string | null;
  numberStatus?: string | null;
  nameStatus?: string | null;
  verifiedName?: string | null;
  businessVerification?: string | null;
  accountReview?: string | null;
  hasPaymentMethod?: boolean | null;
  messagingLimit?: string | null;
  quality?: string | null;
  inbound?: "on" | "off" | "elsewhere" | "unknown" | null;
  /** True when this check switched customer messages back on. */
  inboundFixed?: boolean | null;
  canManageTemplates?: boolean | null;
  templates?: TemplateCounts | null;
}

export const META_LINKS = {
  securityCenter: "https://business.facebook.com/settings/security",
  whatsappManager: "https://business.facebook.com/wa/manage/home/",
  phoneNumbers: "https://business.facebook.com/wa/manage/phone-numbers/",
  billing: "https://business.facebook.com/billing_hub/payment_settings",
  accountQuality: "https://business.facebook.com/business-support-home/",
} as const;

const upper = (value: string | null | undefined) => value?.trim().toUpperCase() || null;

/** How many new customers a day a messaging limit allows; null for no limit. */
export function limitFromTier(tier: string | null | undefined): number | null | undefined {
  const value = upper(tier);
  if (!value) return undefined;
  if (value.includes("UNLIMITED")) return null;
  const match = /TIER_(\d+)(K)?/.exec(value);
  if (!match) return undefined;
  return Number(match[1]) * (match[2] ? 1000 : 1);
}

const count = (value: number) => value.toLocaleString("en-IN");

function reachItem(facts: HealthFacts): HealthItem {
  if (facts.reachable) {
    return {
      key: "connection",
      label: "Number connected",
      state: "done",
      says: "Your number is connected and can send and receive messages.",
    };
  }
  return {
    key: "connection",
    label: "Number connected",
    state: "blocked",
    says: facts.reachProblem?.trim() || "This number could not be opened at Meta.",
    fix: "Reconnect the number, signing in with a Facebook account that is an admin of the business.",
    link: { label: "Reconnect", href: "/integrations" },
  };
}

function numberItem(status: string | null): HealthItem {
  const base = { key: "number", label: "Number is live on WhatsApp" };
  switch (status) {
    case "CONNECTED":
      return { ...base, state: "done", says: "Your number is registered and can send messages." };
    case "PENDING":
      return {
        ...base,
        state: "todo",
        says: "Your number is added but not registered yet, so nothing can be sent from it.",
        fix: "Press Register on this number's card and enter a 6-digit PIN of your choice.",
      };
    case "FLAGGED":
      return {
        ...base,
        state: "todo",
        says: "Meta flagged your number because customers blocked or reported recent messages.",
        fix: "Send only to customers who asked to hear from you for the next 7 days. Meta lifts the flag if quality improves.",
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
    case "RESTRICTED":
      return {
        ...base,
        state: "blocked",
        says: "Meta has restricted your number, so it cannot start new conversations for now.",
        fix: "Open WhatsApp Manager to see why and when the restriction ends, or to ask Meta for a review.",
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
    case "BANNED":
    case "DISCONNECTED":
    case "DELETED":
      return {
        ...base,
        state: "blocked",
        says:
          status === "BANNED"
            ? "Meta has banned this number from WhatsApp Business."
            : "This number is no longer connected to WhatsApp at Meta.",
        fix: "Open WhatsApp Manager to see what happened. A banned number can ask Meta for a review there.",
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
    case null:
      return { ...base, state: "unknown", says: "Meta did not say whether the number is live." };
    default:
      return {
        ...base,
        state: "todo",
        says: `Meta reports this number as ${status.toLowerCase().replace(/_/g, " ")}.`,
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
  }
}

function verificationItem(status: string | null): HealthItem {
  const base = { key: "verification", label: "Business is verified" };
  switch (status) {
    case "VERIFIED":
      return { ...base, state: "done", says: "Meta has verified your business." };
    case "PENDING":
    case "PENDING_SUBMISSION":
    case "PENDING_NEED_MORE_INFO":
      return status === "PENDING"
        ? {
            ...base,
            state: "waiting",
            says: "Meta is checking your business documents. This usually takes 2 to 5 working days.",
          }
        : {
            ...base,
            state: "todo",
            says: "Meta needs more information before it can verify your business.",
            fix: "Open the Security Center in your business settings and finish the verification steps.",
            link: { label: "Open Security Center", href: META_LINKS.securityCenter },
          };
    case "REJECTED":
    case "FAILED":
    case "REVOKED":
      return {
        ...base,
        state: "blocked",
        says: "Meta turned down your business verification.",
        fix: "Open the Security Center to see why, then submit again with documents that show the same business name and address as your website.",
        link: { label: "Open Security Center", href: META_LINKS.securityCenter },
      };
    case "NOT_VERIFIED":
    case "UNVERIFIED":
      return {
        ...base,
        state: "todo",
        says: "Your business is not verified yet. Until it is, you can message only 250 new customers a day.",
        fix: "Verify your business in the Security Center with a GST certificate, a utility bill or a bank statement in the business's name.",
        link: { label: "Start verification", href: META_LINKS.securityCenter },
      };
    case null:
      return { ...base, state: "unknown", says: "Meta did not share your verification status." };
    default:
      return {
        ...base,
        state: "unknown",
        says: `Meta reports verification as ${status.toLowerCase().replace(/_/g, " ")}.`,
        link: { label: "Open Security Center", href: META_LINKS.securityCenter },
      };
  }
}

function reviewItem(status: string | null): HealthItem {
  const base = { key: "review", label: "WhatsApp account approved" };
  switch (status) {
    case "APPROVED":
      return { ...base, state: "done", says: "Meta has approved your WhatsApp Business account." };
    case "PENDING":
      return {
        ...base,
        state: "waiting",
        says: "Meta is reviewing your new WhatsApp account. Templates can't be created until it finishes, usually within 1 to 2 days.",
      };
    case "REJECTED":
      return {
        ...base,
        state: "blocked",
        says: "Meta rejected your WhatsApp account, so templates and new conversations are blocked.",
        fix: "Open Business Support Home to see the reason and request a review.",
        link: { label: "Open Business Support", href: META_LINKS.accountQuality },
      };
    case null:
      return {
        ...base,
        state: "unknown",
        says: "Meta did not share your account's review status.",
      };
    default:
      return {
        ...base,
        state: "unknown",
        says: `Meta reports the account review as ${status.toLowerCase().replace(/_/g, " ")}.`,
      };
  }
}

function nameItem(status: string | null, name: string | null): HealthItem {
  const shown = name ? `\u201c${name}\u201d` : "your display name";
  const base = { key: "name", label: "Display name approved" };
  switch (status) {
    case "APPROVED":
    case "AVAILABLE_WITHOUT_REVIEW":
      return { ...base, state: "done", says: `Customers see ${shown} as your name.` };
    case "PENDING_REVIEW":
    case "NONE":
      return {
        ...base,
        state: "waiting",
        says: `Meta is reviewing ${shown}. Until it is approved, customers see only your number.`,
      };
    case "DECLINED":
    case "REJECTED":
      return {
        ...base,
        state: "todo",
        says: `Meta declined ${shown} as your display name.`,
        fix: "Change it in WhatsApp Manager to the name on your website or shop board. Meta approves names that match the business.",
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
    case null:
      return { ...base, state: "unknown", says: "Meta did not share your display name's status." };
    default:
      return {
        ...base,
        state: "unknown",
        says: `Meta reports the display name as ${status.toLowerCase()}.`,
      };
  }
}

function paymentItem(has: boolean | null | undefined): HealthItem {
  const base = { key: "payment", label: "Payment method added" };
  if (has === true) {
    return {
      ...base,
      state: "done",
      says: "A payment method is on file, so Meta can deliver template messages.",
    };
  }
  if (has === false) {
    return {
      ...base,
      state: "todo",
      says: "No payment method is on file. Meta won't deliver marketing, utility or login templates without one. Replies to customers still work.",
      fix: "Add a card in Meta's Billing & payments, under your WhatsApp Business account.",
      link: { label: "Add a payment method", href: META_LINKS.billing },
    };
  }
  return {
    ...base,
    state: "unknown",
    says: "Meta did not share whether a payment method is on file.",
  };
}

function limitItem(tier: string | null | undefined, verified: boolean): HealthItem {
  const base = { key: "limit", label: "Daily messaging limit" };
  const limit = limitFromTier(tier);
  if (limit === undefined) {
    return { ...base, state: "unknown", says: "Meta did not share your daily limit." };
  }
  if (limit === null) {
    return {
      ...base,
      state: "done",
      says: "No daily limit: you can start conversations with any number of customers.",
    };
  }
  const says = `You can start conversations with up to ${count(limit)} customers a day. Replies to customers who wrote to you don't count.`;
  if (limit <= 250) {
    return {
      ...base,
      state: "todo",
      says,
      fix: verified
        ? "Meta raises the limit as you message more customers with good quality."
        : "Verify your business to raise this to 2,000 a day.",
      link: verified ? undefined : { label: "Start verification", href: META_LINKS.securityCenter },
    };
  }
  return { ...base, state: "done", says };
}

function qualityItem(rating: string | null): HealthItem {
  const base = { key: "quality", label: "Message quality" };
  switch (rating) {
    case "GREEN":
    case "HIGH":
      return { ...base, state: "done", says: "High: customers are happy with your messages." };
    case "YELLOW":
    case "MEDIUM":
      return {
        ...base,
        state: "todo",
        says: "Medium: some customers blocked or reported your messages recently.",
        fix: "Send offers only to customers who agreed to get them, keep them relevant, and add a \u201cStop offers\u201d button.",
      };
    case "RED":
    case "LOW":
      return {
        ...base,
        state: "blocked",
        says: "Low: many customers blocked or reported your messages. Meta may lower your limit or pause your templates.",
        fix: "Pause campaigns for a few days. Then send only to customers who asked to hear from you.",
        link: { label: "Open WhatsApp Manager", href: META_LINKS.phoneNumbers },
      };
    case "UNKNOWN":
    case "NA":
      return {
        ...base,
        state: "done",
        says: "Not rated yet. Meta rates a number once it has sent more messages.",
      };
    case null:
      return { ...base, state: "unknown", says: "Meta did not share your quality rating." };
    default:
      return {
        ...base,
        state: "unknown",
        says: `Meta reports quality as ${rating.toLowerCase()}.`,
      };
  }
}

function inboundItem(state: HealthFacts["inbound"], fixed: boolean): HealthItem {
  const base = { key: "inbound", label: "Customer messages arrive" };
  switch (state) {
    case "on":
      return {
        ...base,
        state: "done",
        says: fixed
          ? "Customer messages had stopped arriving. This check switched them back on."
          : "Customer messages arrive in your inbox, chatbots and forms.",
      };
    case "off":
      return {
        ...base,
        state: "blocked",
        says: "Customer messages are not reaching your inbox, so chatbots and replies stay silent.",
        fix: "Reconnect the number. That switches customer messages back on.",
        link: { label: "Reconnect", href: "/integrations" },
      };
    case "elsewhere":
      return {
        ...base,
        state: "blocked",
        says: "Customer messages from this number are going to another app, not this one.",
        fix: "Reconnect the number here, and disconnect it from the other app if you no longer use it.",
        link: { label: "Reconnect", href: "/integrations" },
      };
    default:
      return { ...base, state: "unknown", says: "Couldn't check where customer messages go." };
  }
}

function templatesItem(
  can: boolean | null | undefined,
  counts: TemplateCounts | null | undefined,
): HealthItem {
  const base = { key: "templates", label: "Templates can be created" };
  if (can === false) {
    return {
      ...base,
      state: "blocked",
      says: "Meta won't allow templates to be created from here on this account.",
      fix: "Reconnect the number and allow every permission Meta asks for. Until then, create templates in WhatsApp Manager and press Sync on the Templates page.",
      link: { label: "Reconnect", href: "/integrations" },
    };
  }
  if (counts && counts.rejected > 0) {
    return {
      ...base,
      state: "todo",
      says: `${counts.rejected} template${counts.rejected === 1 ? " was" : "s were"} rejected by Meta.`,
      fix: "Open Templates to see Meta's reason, then write a new one. The Meta rules check there flags what usually gets rejected.",
      link: { label: "Open Templates", href: "/templates" },
    };
  }
  if (counts && counts.stuck > 0) {
    return {
      ...base,
      state: "todo",
      says: `${counts.stuck} template${counts.stuck === 1 ? " has" : "s have"} been waiting for Meta for more than two days.`,
      fix: "Press Sync with Meta on the Templates page. Meta often decided already and never sent the answer back.",
      link: { label: "Open Templates", href: "/templates" },
    };
  }
  if (can === true) {
    return {
      ...base,
      state: "done",
      says: counts?.approved
        ? `You have ${counts.approved} approved template${counts.approved === 1 ? "" : "s"}.`
        : "You can create templates. None are approved yet.",
    };
  }
  return { ...base, state: "unknown", says: "Couldn't check whether templates can be created." };
}

/** The checklist for one number, in the order a business would fix it. */
export function accountChecklist(facts: HealthFacts): HealthItem[] {
  const items: HealthItem[] = [reachItem(facts)];
  // Without a login that opens the number, every other answer is a guess.
  if (!facts.reachable) return items;

  const verification = upper(facts.businessVerification);
  items.push(
    numberItem(upper(facts.numberStatus)),
    verificationItem(verification),
    reviewItem(upper(facts.accountReview)),
    nameItem(upper(facts.nameStatus), facts.verifiedName?.trim() || null),
    paymentItem(facts.hasPaymentMethod),
    limitItem(facts.messagingLimit, verification === "VERIFIED"),
    qualityItem(upper(facts.quality)),
    inboundItem(facts.inbound ?? null, Boolean(facts.inboundFixed)),
    templatesItem(facts.canManageTemplates, facts.templates),
  );
  return items;
}

export interface ChecklistSummary {
  done: number;
  total: number;
  /** Things the business has to do, most serious first. */
  toFix: HealthItem[];
  waiting: number;
  headline: string;
  tone: "green" | "amber" | "red" | "grey";
}

const RANK: Record<HealthState, number> = { blocked: 0, todo: 1, waiting: 2, unknown: 3, done: 4 };

export function summarise(items: readonly HealthItem[]): ChecklistSummary {
  const done = items.filter((item) => item.state === "done").length;
  const toFix = items
    .filter((item) => item.state === "blocked" || item.state === "todo")
    .sort((a, b) => RANK[a.state] - RANK[b.state]);
  const blocked = toFix.filter((item) => item.state === "blocked").length;
  const waiting = items.filter((item) => item.state === "waiting").length;

  let headline: string;
  let tone: ChecklistSummary["tone"];
  if (blocked > 0) {
    headline = `${blocked} thing${blocked === 1 ? " is" : "s are"} stopping messages. Fix ${blocked === 1 ? "it" : "them"} first.`;
    tone = "red";
  } else if (toFix.length > 0) {
    headline = `${toFix.length} thing${toFix.length === 1 ? "" : "s"} to do for smoother sending.`;
    tone = "amber";
  } else if (waiting > 0) {
    headline = `All set on your side. Waiting for Meta on ${waiting} thing${waiting === 1 ? "" : "s"}.`;
    tone = "amber";
  } else if (done === items.length) {
    headline = "Everything is ready. Your account is healthy.";
    tone = "green";
  } else {
    headline = "Ready to send. A few things could not be checked.";
    tone = "grey";
  }
  return { done, total: items.length, toFix, waiting, headline, tone };
}

const isString = (value: unknown): value is string => typeof value === "string";
const optionalString = (value: unknown) => (isString(value) ? value : null);
const optionalBoolean = (value: unknown) => (typeof value === "boolean" ? value : null);
const INBOUND = new Set(["on", "off", "elsewhere", "unknown"]);

function readCounts(value: unknown): TemplateCounts | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const n = (key: string) =>
    typeof raw[key] === "number" && Number.isFinite(raw[key]) ? (raw[key] as number) : 0;
  return {
    approved: n("approved"),
    pending: n("pending"),
    rejected: n("rejected"),
    stuck: n("stuck"),
  };
}

/** A stored snapshot, read back defensively: it is JSON from the database. */
export function readStoredFacts(value: unknown): HealthFacts | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isString(raw.checkedAt) || typeof raw.reachable !== "boolean") return null;
  return {
    checkedAt: raw.checkedAt,
    reachable: raw.reachable,
    reachProblem: optionalString(raw.reachProblem),
    numberStatus: optionalString(raw.numberStatus),
    nameStatus: optionalString(raw.nameStatus),
    verifiedName: optionalString(raw.verifiedName),
    businessVerification: optionalString(raw.businessVerification),
    accountReview: optionalString(raw.accountReview),
    hasPaymentMethod: optionalBoolean(raw.hasPaymentMethod),
    messagingLimit: optionalString(raw.messagingLimit),
    quality: optionalString(raw.quality),
    inbound:
      isString(raw.inbound) && INBOUND.has(raw.inbound)
        ? (raw.inbound as HealthFacts["inbound"])
        : null,
    inboundFixed: optionalBoolean(raw.inboundFixed),
    canManageTemplates: optionalBoolean(raw.canManageTemplates),
    templates: readCounts(raw.templates),
  };
}

const STUCK_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** Template counts for one account, from its rows in message_templates. */
export function countTemplates(
  rows: readonly {
    status: string | null;
    created_at?: string | null;
    updated_at?: string | null;
  }[],
  now: number,
): TemplateCounts {
  const counts: TemplateCounts = { approved: 0, pending: 0, rejected: 0, stuck: 0 };
  for (const row of rows) {
    const status = row.status?.toLowerCase();
    if (status === "approved") counts.approved += 1;
    else if (status === "rejected") counts.rejected += 1;
    else if (status === "pending" || status === "in_appeal") {
      counts.pending += 1;
      const since = Date.parse(row.updated_at ?? row.created_at ?? "");
      if (Number.isFinite(since) && now - since > STUCK_AFTER_MS) counts.stuck += 1;
    }
  }
  return counts;
}
