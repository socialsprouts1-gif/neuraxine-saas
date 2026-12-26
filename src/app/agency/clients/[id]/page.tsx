import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientState, plansFor, requireAgency } from "@/lib/agency";
import { PageHeader, Card, Badge, StatCard, Table, Td, statusTone } from "@/components/ui/primitives";
import ActionForm, { SelectField } from "@/components/ui/ActionForm";
import LocalTime from "@/components/ui/LocalTime";
import FeatureGrid from "@/app/(admin)/admin/FeatureGrid";
import { formatMoney } from "@/types/admin";
import { featureDef, killedKeys, resolveFeatures } from "@/lib/features";
import { assignClientPlan, saveClientFeatures } from "../../actions";
import PauseControls from "./PauseControls";

// One client, as its agency manages it: plan, pause, features, people.
// Never its inbox, contacts or messages — those are the business's own.

export const dynamic = "force-dynamic";

export default async function AgencyClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { brand } = await requireAgency();
  const { id } = await params;
  const admin = createAdminClient();

  const { data: org } = await admin
    .from("organizations")
    .select("id, name, created_at, brand_id, feature_overrides, suspended_at, suspended_reason")
    .eq("id", id)
    .maybeSingle();
  // Somebody else's client reads exactly like one that does not exist.
  if (!org || org.brand_id !== brand.id) notFound();

  const [{ data: subscription }, { data: members }, { data: orders }, { data: settings }, plans] = await Promise.all([
    admin
      .from("subscriptions")
      .select("status, current_period_end, plans(name, feature_keys)")
      .eq("org_id", id)
      .maybeSingle(),
    admin.from("org_members").select("user_id, role, created_at").eq("org_id", id),
    admin
      .from("orders")
      .select("id, description, amount_cents, currency, status, created_at")
      .eq("org_id", id)
      .order("created_at", { ascending: false })
      .limit(10),
    admin.from("platform_settings").select("key, value").in("key", ["feature_defaults", "feature_kill"]),
    plansFor(admin, brand.id),
  ]);

  const people = await Promise.all(
    (members ?? []).map(async (member) => {
      const { data } = await admin.auth.admin.getUserById(member.user_id);
      return { ...member, email: data.user?.email ?? "—", lastSeen: data.user?.last_sign_in_at ?? null };
    })
  );

  const plan = subscription?.plans as { name: string; feature_keys?: string[] } | null | undefined;
  const stored = new Map((settings ?? []).map((row) => [row.key, row.value]));
  const platform = stored.get("feature_defaults");
  const disabled = stored.get("feature_kill");
  const effective = resolveFeatures({ platform, plan: plan?.feature_keys, org: org.feature_overrides, disabled });
  const fromPlan = resolveFeatures({ platform, plan: plan?.feature_keys });
  const withdrawn = killedKeys(disabled).map((key) => featureDef(key)?.label ?? key);
  const state = clientState({ suspendedAt: org.suspended_at, status: subscription?.status ?? null });

  return (
    <div className="p-6 md:p-8">
      <Link
        href="/agency/clients"
        className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors mb-4"
      >
        <ArrowLeft className="w-4 h-4" />
        All clients
      </Link>

      <PageHeader title={org.name} subtitle={`Joined ${new Date(org.created_at).toLocaleDateString("en-IN")}`} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Plan" value={plan?.name ?? "None"} tone="accent" />
        <StatCard label="State" value={state.label} />
        <StatCard
          label="Renews"
          value={subscription?.current_period_end ? new Date(subscription.current_period_end).toLocaleDateString("en-IN") : "—"}
        />
        <StatCard label="People" value={people.length} />
      </div>

      <Card className="mb-6">
        <h2 className="font-semibold mb-1">Plan</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          Switch a plan on for a client who paid you another way, like cash or UPI. No payment is taken
          here. A client who buys from their own Billing page pays you online and is switched on by
          itself.
        </p>
        {plans.length > 0 ? (
          <ActionForm action={assignClientPlan} submitLabel="Switch plan on" compact>
            <input type="hidden" name="org_id" value={org.id} />
            <div className="grid sm:grid-cols-2 gap-3">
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
              <SelectField
                label="As"
                name="status"
                defaultValue="active"
                options={[
                  { value: "active", label: "Paid" },
                  { value: "trialing", label: "Trial" },
                  { value: "past_due", label: "Payment due" },
                  { value: "cancelled", label: "Cancelled" },
                ]}
              />
            </div>
          </ActionForm>
        ) : (
          <p className="text-sm text-[#FACC15]">
            You have no plans yet. <Link href="/agency/plans" className="underline">Create one</Link> first.
          </p>
        )}
      </Card>

      <Card className="mb-6">
        <h2 className="font-semibold mb-1">Pause</h2>
        <p className="text-xs text-white/45 leading-relaxed mb-4 max-w-2xl">
          A paused account sees a notice on every screen and stops being counted on your bill. Billing
          and Settings stay open, so they can sort out payment.
        </p>
        <PauseControls orgId={org.id} paused={Boolean(org.suspended_at)} reason={org.suspended_reason ?? ""} />
      </Card>

      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <h2 className="font-semibold">Features</h2>
          {plan && <Badge tone="blue">on the {plan.name} plan</Badge>}
        </div>
        <FeatureGrid
          action={saveClientFeatures}
          hiddenFields={{ org_id: org.id }}
          enabled={effective}
          planKeys={fromPlan}
          note={[
            plan
              ? `Starts from what ${plan.name} includes. Anything you change here applies to this client alone.`
              : "No plan yet, so they currently get everything. Anything you switch off applies to this client alone.",
            withdrawn.length > 0 ? `${withdrawn.join(", ")} cannot be switched on right now.` : null,
          ]
            .filter(Boolean)
            .join(" ")}
          submitLabel="Save features"
        />
      </Card>

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <div>
          <h2 className="font-semibold mb-3">People</h2>
          <Table head={["Email", "Role", "Last seen"]}>
            {people.map((person) => (
              <tr key={person.user_id}>
                <Td className="text-sm break-all">{person.email}</Td>
                <Td className="text-xs text-white/60">{person.role}</Td>
                <Td className="text-xs text-white/45 whitespace-nowrap">
                  {person.lastSeen ? <LocalTime iso={person.lastSeen} /> : "never"}
                </Td>
              </tr>
            ))}
          </Table>
        </div>
        <div>
          <h2 className="font-semibold mb-3">Payments</h2>
          {(orders ?? []).length === 0 ? (
            <p className="text-sm text-white/45">No payments yet.</p>
          ) : (
            <Table head={["What", "Amount", "Status", "Date"]}>
              {(orders ?? []).map((order) => (
                <tr key={order.id}>
                  <Td className="text-xs text-white/70">{order.description ?? "—"}</Td>
                  <Td className="tabular-nums whitespace-nowrap">{formatMoney(order.amount_cents, order.currency)}</Td>
                  <Td>
                    <Badge tone={statusTone(order.status)}>{order.status}</Badge>
                  </Td>
                  <Td className="text-xs text-white/45 whitespace-nowrap">
                    <LocalTime iso={order.created_at} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      </div>
    </div>
  );
}
