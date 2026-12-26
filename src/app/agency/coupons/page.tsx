import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { PageHeader, Card, Badge, Table, Td, EmptyState } from "@/components/ui/primitives";
import ActionForm, { Field, SelectField } from "@/components/ui/ActionForm";
import LocalTime from "@/components/ui/LocalTime";
import { formatMoney, type Coupon } from "@/types/admin";
import { saveAgencyCoupon, toggleAgencyCoupon } from "../actions";

export const dynamic = "force-dynamic";

export default async function AgencyCouponsPage() {
  const { brand } = await requireAgency();
  const { data } = await createAdminClient()
    .from("coupons")
    .select("*")
    .order("created_at", { ascending: false });
  // Filtered here so the page still opens before the agency update runs.
  const coupons = ((data ?? []) as Coupon[]).filter((coupon) => coupon.brand_id === brand.id);

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Coupons"
        subtitle="Discount codes for your clients. They type the code on their Billing page."
      />

      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="order-2 lg:order-1">
          {coupons.length === 0 ? (
            <EmptyState title="No codes yet" description="Create one on the right, then share it with a client." />
          ) : (
            <Table head={["Code", "Discount", "Used", "Ends", "State", ""]}>
              {coupons.map((coupon) => (
                <tr key={coupon.id} className="hover:bg-white/3 transition-colors">
                  <Td className="font-mono font-medium">{coupon.code}</Td>
                  <Td className="tabular-nums">
                    {coupon.discount_type === "percent"
                      ? `${coupon.discount_value}% off`
                      : `${formatMoney(coupon.discount_value)} off`}
                  </Td>
                  <Td className="text-xs text-white/60 tabular-nums">
                    {coupon.times_redeemed}
                    {coupon.max_redemptions ? ` of ${coupon.max_redemptions}` : ""}
                  </Td>
                  <Td className="text-xs text-white/45 whitespace-nowrap">
                    {coupon.expires_at ? <LocalTime iso={coupon.expires_at} /> : "never"}
                  </Td>
                  <Td>
                    <Badge tone={coupon.is_active ? "green" : "grey"}>{coupon.is_active ? "on" : "off"}</Badge>
                  </Td>
                  <Td>
                    <ActionForm action={toggleAgencyCoupon} submitLabel={coupon.is_active ? "Turn off" : "Turn on"} compact variant="quiet">
                      <input type="hidden" name="id" value={coupon.id} />
                    </ActionForm>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </div>

        <Card className="order-1 lg:order-2">
          <h2 className="font-semibold mb-4">New code</h2>
          <ActionForm action={saveAgencyCoupon} submitLabel="Save code" resetOnSuccess>
            <div className="space-y-3">
              <Field label="Code" name="code" placeholder="WELCOME20" required />
              <div className="grid grid-cols-2 gap-3">
                <SelectField
                  label="Type"
                  name="discount_type"
                  options={[
                    { value: "percent", label: "% off" },
                    { value: "fixed", label: "₹ off" },
                  ]}
                />
                <Field label="Amount" name="discount_value" placeholder="20" required />
              </div>
              <Field label="How many times it can be used" name="max_redemptions" placeholder="No limit" />
              <Field label="Ends on" name="expires_at" type="date" />
            </div>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
