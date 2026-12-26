import { createAdminClient } from "@/lib/supabase/admin";
import { plansFor, requireAgency } from "@/lib/agency";
import { PageHeader, Card, Badge, EmptyState } from "@/components/ui/primitives";
import ActionForm, { Field, SelectField, TextareaField } from "@/components/ui/ActionForm";
import { formatMoney, type Plan } from "@/types/admin";
import { resolveFeatures } from "@/lib/features";
import { saveAgencyPlan, toggleAgencyPlan } from "../actions";
import AgencyPlanFeatures from "./AgencyPlanFeatures";

// The agency's own price list. Its clients see these, and only these, on
// their Billing page and on the agency's own address.

export const dynamic = "force-dynamic";

function PlanFields({ plan }: { plan?: Plan }) {
  const text = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Plan name" name="name" defaultValue={plan?.name} placeholder="Growth" required />
        <Field
          label="Price (₹)"
          name="price"
          defaultValue={plan ? String(plan.price_cents / 100) : ""}
          placeholder="1999"
          required
        />
        <SelectField
          label="Billed"
          name="billing_interval"
          defaultValue={plan?.billing_interval ?? "monthly"}
          options={[
            { value: "monthly", label: "Every month" },
            { value: "yearly", label: "Every year" },
          ]}
        />
        <Field label="Order on the page" name="sort_order" defaultValue={text(plan?.sort_order)} placeholder="1" />
      </div>
      <Field label="One-line description" name="description" defaultValue={plan?.description ?? ""} placeholder="For growing teams" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Field label="Messages a month" name="message_limit" defaultValue={text(plan?.message_limit)} placeholder="No limit" />
        <Field label="Contacts" name="contact_limit" defaultValue={text(plan?.contact_limit)} placeholder="No limit" />
        <Field label="Team members" name="seat_limit" defaultValue={text(plan?.seat_limit)} placeholder="No limit" />
        <Field label="WhatsApp numbers" name="number_limit" defaultValue={text(plan?.number_limit)} placeholder="No limit" />
      </div>
      <TextareaField
        label="What's included (one per line)"
        name="features"
        rows={3}
        defaultValue={(plan?.features ?? []).join("\n")}
        placeholder={"AI assistant\nBulk campaigns\nPriority support"}
        hint="Shown on your pricing page."
      />
    </div>
  );
}

export default async function AgencyPlansPage() {
  const { brand } = await requireAgency();
  const plans = await plansFor(createAdminClient(), brand.id, { activeOnly: false });

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Plans"
        subtitle="Your prices for your clients. They see these on their Billing page and pay you directly."
      />

      <div className="grid lg:grid-cols-[1fr_400px] gap-6 items-start">
        <div className="order-2 lg:order-1 space-y-4">
          {plans.length === 0 ? (
            <EmptyState
              title="No plans yet"
              description="Create your first plan on the right. Until then your clients have nothing to buy."
            />
          ) : (
            plans.map((plan) => (
              <Card key={plan.id}>
                <div className="flex flex-wrap items-center gap-2.5 mb-1">
                  <h3 className="font-semibold">{plan.name}</h3>
                  <Badge tone={plan.is_active ? "green" : "grey"}>{plan.is_active ? "on sale" : "hidden"}</Badge>
                  <span className="text-sm text-white/70 tabular-nums">
                    {formatMoney(plan.price_cents, plan.currency)} {plan.billing_interval === "yearly" ? "a year" : "a month"}
                  </span>
                  <div className="ml-auto">
                    <ActionForm action={toggleAgencyPlan} submitLabel={plan.is_active ? "Hide" : "Put on sale"} compact variant="quiet">
                      <input type="hidden" name="id" value={plan.id} />
                    </ActionForm>
                  </div>
                </div>
                {plan.description && <p className="text-xs text-white/50 mb-2">{plan.description}</p>}
                <details className="mt-2">
                  <summary className="text-xs text-accent-ink cursor-pointer select-none">Edit details</summary>
                  <div className="mt-3">
                    <ActionForm action={saveAgencyPlan} submitLabel="Save plan">
                      <input type="hidden" name="id" value={plan.id} />
                      <PlanFields plan={plan} />
                    </ActionForm>
                  </div>
                </details>
                <AgencyPlanFeatures
                  planId={plan.id}
                  planName={plan.name}
                  enabled={resolveFeatures({ plan: plan.feature_keys })}
                />
              </Card>
            ))
          )}
        </div>

        <Card className="order-1 lg:order-2">
          <h2 className="font-semibold mb-1">New plan</h2>
          <p className="text-xs text-white/45 mb-4">Leave a limit empty for no limit.</p>
          <ActionForm action={saveAgencyPlan} submitLabel="Create plan" resetOnSuccess>
            <PlanFields />
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
