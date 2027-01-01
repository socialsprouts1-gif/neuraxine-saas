import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  agencyBill,
  agencyPlanSlug,
  billableClients,
  paidLabel,
  readAgencyRates,
} from "../src/lib/agency-bill.ts";

const today = new Date("2026-12-26T10:00:00Z");

test("rates default to ₹200 a client and ₹15,000 a year before anything is set", () => {
  const rates = readAgencyRates(null);
  assert.equal(rates.perClientCents, 20000);
  assert.equal(rates.yearlyCents, 1500000);
  assert.equal(rates.paidUntil, null);
});

test("only clients that are not suspended are billed", () => {
  assert.equal(billableClients([{ suspended_at: null }, { suspended_at: "2026-12-01" }, {}]), 2);
});

test("an agency that has paid nothing owes the yearly fee and this month's clients", () => {
  const bill = agencyBill(readAgencyRates({ per_client_fee_cents: 20000, yearly_fee_cents: 2000000 }), 7, today);
  assert.equal(bill.monthlyCents, 140000);
  assert.equal(bill.yearly.state, "due");
  assert.equal(bill.dueNowCents, 2000000 + 140000);
});

test("paid-up dates move the bill through paid, ending soon and overdue", () => {
  const paid = agencyBill(readAgencyRates({ paid_until: "2027-11-30", clients_paid_until: "2027-01-20" }), 3, today);
  assert.equal(paid.yearly.state, "paid");
  assert.equal(paid.monthly.state, "paid");
  assert.equal(paid.dueNowCents, 0);

  const soon = agencyBill(readAgencyRates({ paid_until: "2027-01-10", clients_paid_until: "2026-12-30" }), 3, today);
  assert.equal(soon.yearly.state, "renew_soon");
  assert.equal(soon.monthly.state, "renew_soon");
  assert.equal(paidLabel(soon.yearly.state, soon.yearly.daysLeft), "Ends in 15 days");

  const late = agencyBill(readAgencyRates({ paid_until: "2026-12-20", clients_paid_until: "2026-12-20" }), 3, today);
  assert.equal(late.yearly.state, "overdue");
  assert.equal(paidLabel(late.yearly.state, late.yearly.daysLeft), "Overdue by 6 days");
  assert.equal(late.dueNowCents, 1500000 + 60000);
});

test("an agency's plan slug cannot collide with the platform's or another agency's", () => {
  assert.equal(agencyPlanSlug("acme", "Pro Plan"), "acme--pro-plan");
  assert.notEqual(agencyPlanSlug("acme", "Pro"), agencyPlanSlug("zeta", "Pro"));
  assert.equal(agencyPlanSlug("acme", "!!!"), "acme--plan");
});
