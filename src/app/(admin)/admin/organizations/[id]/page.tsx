import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/org";
import { PageHeader, Card, Badge, StatCard } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/types/admin";
import { resolveFeatures, killedKeys, featureDef } from "@/lib/features";
import FeatureGrid from "../../FeatureGrid";
import ActionForm, { Field, SelectField } from "@/components/ui/ActionForm";
import { adjustAiCredits, adjustWalletBalance, assignPlan } from "../../actions";
import { creditsLeft } from "@/lib/ai-credits";
import { saveOrgFeatures } from "../../actions";
import SuspendControls from "./SuspendControls";

export default async function AdminOrganizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePlatformAdmin();
  const { id } = await params;
  // Service role: this page is reached from the list above, and would
  // otherwise 404 on every workspace the admin is not a member of.
  const supabase = createAdminClient();

  const [
    { data: org },
    { data: subscription },
    { data: members },
    { data: defaults },
    { data: allPlans },
  ] =
    await Promise.all([
      supabase
        .from("organizations")
        .select(
          "id, name, created_at, brand_id, feature_overrides, suspended_at, suspended_reason, wallet_balance_micros, wallet_currency, ai_credits_granted, ai_credits_used"
        )
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("subscriptions")
        .select("status, plans(name, feature_keys)")
        .eq("org_id", id)
        .maybeSingle(),
      supabase.from("org_members").select("user_id, role").eq("org_id", id),
      supabase
        .from("platform_settings")
        .select("key, value")
        .in("key", ["feature_defaults", "feature_kill"]),
      supabase
        .from("plans")
        .select("*")
        .eq("is_active", true)
        .order("sort_order"),
    ]);

  if (!org) notFound();

  // Its agency's plans first for an agency's client, then your own.
  const plans = (allPlans ?? [])
    .filter((option) => {
      const owner = (option as { brand_id?: string | null }).brand_id ?? null;
      return owner === null || owner === org.brand_id;
    })
    .sort((a, b) => Number(Boolean((b as { brand_id?: string | null }).brand_id)) - Number(Boolean((a as { brand_id?: string | null }).brand_id)));

  const plan = subscription?.plans as { name: string; feature_keys?: string[] } | null | undefined;

  // What the customer actually has now, and what they would have from the
  // plan alone. The grid marks the difference between the two so it is
  // obvious which boxes are a deliberate exception for this workspace.
  const settings = new Map((defaults ?? []).map((row) => [row.key, row.value]));
  const platform = settings.get("feature_defaults");
  const disabled = settings.get("feature_kill");

  const effective = resolveFeatures({
    platform,
    plan: plan?.feature_keys,
    org: org.feature_overrides,
    disabled,
  });
  const fromPlan = resolveFeatures({ platform, plan: plan?.feature_keys });

  // A feature withdrawn platform-wide cannot be granted here, so the grid
  // must not offer it as if it could. Ticking a box that silently loses
  // is the same lie as a green confirmation over a write RLS filtered out.
  const withdrawn = killedKeys(disabled)
    .map((key) => featureDef(key)?.label ?? key)
    .sort();

  return (
    <div className="p-6 md:p-8">
      <Link
        href="/admin/organizations"
        className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors mb-4"
      >
        <ArrowLeft className="w-4 h-4" />
        All organizations
      </Link>

      <PageHeader
        title={org.name}
        subtitle={`Created ${formatDate(org.created_at)} · ${org.id}`}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Plan" value={plan?.name ?? "None"} />
        <StatCard label="Subscription" value={subscription?.status ?? "—"} />
        <StatCard label="Members" value={members?.length ?? 0} />
        <StatCard
          label="Status"
          value={org.suspended_at ? "Suspended" : "Active"}
        />
      </div>

      {/* Assigning a plan lived on the organizations list, two clicks and a
          screen away from the access grid it decides the starting point
          for. Both belong wherever somebody is deciding what a customer
          gets. */}
      <Card className="mb-6">
        <h2 className="font-semibold mb-1">Plan</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          {plan
            ? `On ${plan.name}${subscription?.status ? `, ${subscription.status}` : ""}. Changing it here assigns the plan directly — no payment is taken, so use it for a customer who has paid another way, or to put someone on a tier while you sort billing out.`
            : "No plan yet. Assigning one here does not take a payment — it grants the tier outright. A customer who buys one themselves from the Billing screen is activated by the gateway instead."}
        </p>
        {plans && plans.length > 0 ? (
          <ActionForm action={assignPlan} submitLabel="Assign plan" compact>
            <input type="hidden" name="org_id" value={org.id} />
            <SelectField
              label="Plan"
              name="plan_id"
              options={plans.map((option) => ({
                value: option.id,
                label: `${option.name} · ${formatMoney(option.price_cents, option.currency)} ${
                  option.billing_interval === "yearly" ? "a year" : "a month"
                }`,
              }))}
            />
          </ActionForm>
        ) : (
          <p className="text-sm text-[#FACC15]">
            No active plans to assign. Create one under Plans first.
          </p>
        )}
      </Card>

      {/* The only way to put money in before the card gateway is
          connected, which is how this gets tested at all — and the only
          way to correct a balance that leaves a line on the customer's
          own statement saying who did it and why. */}
      <Card className="mb-6">
        <h2 className="font-semibold mb-1">Message wallet</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          Balance:{" "}
          <span className="text-white/80 font-semibold">
            {formatMoney(org.wallet_balance_micros ?? 0, org.wallet_currency ?? "INR")}
          </span>
          . Adding money here takes no payment — use it for a customer who paid another way, or to
          put something right. A minus sign takes money off. Whatever you write as the reason is
          what they see on their statement.
        </p>
        <ActionForm action={adjustWalletBalance} submitLabel="Apply" compact>
          <input type="hidden" name="org_id" value={org.id} />
          <Field
            label={`Amount (${org.wallet_currency ?? "INR"})`}
            name="amount"
            type="number"
            placeholder="500"
            hint="In whole units, not paise. -500 takes money off."
          />
          <Field
            label="Reason"
            name="reason"
            placeholder="Goodwill credit after the 12 Oct outage"
          />
        </ActionForm>
      </Card>

      <Card className="mb-6">
        <h2 className="font-semibold mb-1">AI allowance</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          Left:{" "}
          <span className="text-white/80 font-semibold">
            {creditsLeft({
              granted: org.ai_credits_granted ?? 0,
              used: org.ai_credits_used ?? 0,
            }).toLocaleString("en-IN")}{" "}
            AI replies
          </span>{" "}
          — {(org.ai_credits_used ?? 0).toLocaleString("en-IN")} of{" "}
          {(org.ai_credits_granted ?? 0).toLocaleString("en-IN")} used. These are replies on your
          own AI key, which you pay for. A workspace that has pasted its own key under Integrations
          spends its own money and is never counted here. When this reaches zero the assistant
          stops and tells them to add a key or ask you for more. A minus sign takes replies away.
        </p>
        <ActionForm action={adjustAiCredits} submitLabel="Apply" compact>
          <input type="hidden" name="org_id" value={org.id} />
          <Field
            label="AI replies"
            name="amount"
            type="number"
            placeholder="500"
            hint="Whole replies. -500 takes them away."
          />
          <Field label="Reason" name="reason" placeholder="Included with the Growth plan" />
        </ActionForm>
      </Card>

      <Card className="mb-6">
        <h2 className="font-semibold mb-1">Suspension</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          A suspended workspace shows a banner on every screen. Billing and Settings stay
          reachable on purpose — locking somebody out of the page that explains the problem is
          how a late payment turns into a lost customer.
        </p>
        <SuspendControls
          orgId={org.id}
          suspended={Boolean(org.suspended_at)}
          reason={org.suspended_reason ?? ""}
        />
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <h2 className="font-semibold">Feature access</h2>
          {plan && <Badge tone="blue">on the {plan.name} plan</Badge>}
        </div>
        <FeatureGrid
          action={saveOrgFeatures}
          hiddenFields={{ org_id: org.id }}
          enabled={effective}
          planKeys={fromPlan}
          note={
            [
              plan
                ? `Starts from what the ${plan.name} plan includes. Anything you change here is stored as an exception for this workspace alone, and marked "override" — so if they move to another tier, only the exceptions follow them.`
                : "This workspace has no plan, so it currently gets everything. Anything you switch off here is stored as an exception for this workspace alone.",
              withdrawn.length > 0
                ? `${withdrawn.join(", ")} ${withdrawn.length === 1 ? "is" : "are"} switched off for the whole platform under Admin → Features, and cannot be turned back on from here.`
                : null,
            ]
              .filter(Boolean)
              .join(" ")
          }
          submitLabel="Save access"
        />
      </Card>
    </div>
  );
}
