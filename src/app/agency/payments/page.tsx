import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { loadIntegration } from "@/lib/integration-store";
import { PAYMENT_PROVIDERS } from "@/lib/provider-meta";
import { PageHeader, Card, Badge } from "@/components/ui/primitives";
import ActionForm, { SelectField } from "@/components/ui/ActionForm";
import { emailBrand } from "@/lib/email";
import { saveAgencyGateway } from "../actions";

// Where the agency's clients pay: the agency's own Razorpay, Cashfree or
// Stripe, connected on one of the agency's own workspaces. The money goes
// straight to the agency; the platform never holds it.

export const dynamic = "force-dynamic";

const NAMES: Record<string, string> = { razorpay: "Razorpay", cashfree: "Cashfree", stripe: "Stripe" };

export default async function AgencyPaymentsPage() {
  const { brand, userId } = await requireAgency();
  const admin = createAdminClient();

  const { data: memberships } = await admin
    .from("org_members")
    .select("org_id, role, organizations(name)")
    .eq("user_id", userId)
    .in("role", ["owner", "admin"]);

  const workspaces = await Promise.all(
    (memberships ?? []).map(async (row) => {
      const connected: string[] = [];
      for (const provider of PAYMENT_PROVIDERS) {
        if (await loadIntegration(admin, row.org_id, provider)) connected.push(provider);
      }
      return {
        id: row.org_id,
        name: (row.organizations as { name?: string } | null)?.name ?? "Workspace",
        connected,
      };
    })
  );

  const choices = workspaces.flatMap((workspace) =>
    workspace.connected.map((provider) => ({
      value: `${workspace.id}|${provider}`,
      label: `${NAMES[provider] ?? provider} on ${workspace.name}`,
    }))
  );

  const current = brand.paymentOrgId && brand.paymentProvider ? `${brand.paymentOrgId}|${brand.paymentProvider}` : "";
  const currentLabel = choices.find((choice) => choice.value === current)?.label;
  const host = brand.domain ? `https://${brand.domain}` : emailBrand().appUrl;

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-3xl">
      <PageHeader
        title="Payments"
        subtitle="Your clients pay you directly, into your own payment account. We never hold your money."
      />

      <Card>
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-semibold">Where your clients pay</h2>
          {current ? <Badge tone="green">connected</Badge> : <Badge tone="amber">not set up</Badge>}
        </div>
        <p className="text-sm text-white/55 mb-4">
          {currentLabel
            ? `Payments go to ${currentLabel}.`
            : current
              ? "The account you chose is no longer connected. Pick another."
              : "Until you pick one, clients cannot pay online. You can still switch plans on by hand from Clients."}
        </p>
        {choices.length > 0 ? (
          <ActionForm action={saveAgencyGateway} submitLabel="Save">
            <SelectField
              label="Payment account"
              name="choice"
              defaultValue={current}
              options={[{ value: "", label: "None — I collect payments myself" }, ...choices]}
            />
          </ActionForm>
        ) : (
          <p className="text-sm text-[#FACC15]">
            No payment account is connected on any of your workspaces yet. Follow the steps below first.
          </p>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold mb-3">How to connect your payment account</h2>
        <ol className="space-y-2.5 text-sm text-white/70 list-decimal pl-5">
          <li>
            Open{" "}
            <Link href="/overview" className="text-accent-ink hover:underline">
              your own workspace
            </Link>{" "}
            and go to <span className="text-white">Integrations</span>.
          </li>
          <li>Connect Razorpay (or Cashfree or Stripe) with your own keys.</li>
          <li>
            In your Razorpay dashboard, add a webhook to{" "}
            <code className="text-accent-ink break-all">{host}/api/webhooks/payments/razorpay</code> with the
            “payment link paid” and “payment captured” events, and save the same webhook secret in Integrations.
          </li>
          <li>Come back here and pick that account above.</li>
        </ol>
        <p className="text-xs text-white/40 mt-4">
          When a client pays, their plan switches on by itself. No need to do anything by hand.
        </p>
      </Card>
    </div>
  );
}
