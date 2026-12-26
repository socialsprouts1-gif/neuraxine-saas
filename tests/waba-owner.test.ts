import { strict as assert } from "node:assert";
import { test } from "node:test";
import { portfolioUrl, readWabaOwner, templateManagerUrl } from "../src/lib/meta-links.ts";

test("template creation opens WhatsApp Manager in the right portfolio and account", () => {
  assert.equal(
    templateManagerUrl("1234567890", "998877"),
    "https://business.facebook.com/latest/whatsapp_manager/message_templates?business_id=998877&asset_id=1234567890"
  );
  assert.equal(
    templateManagerUrl("1234567890"),
    "https://business.facebook.com/latest/whatsapp_manager/message_templates?asset_id=1234567890"
  );
});

test("the portfolio link opens that portfolio's WhatsApp account settings", () => {
  assert.equal(
    portfolioUrl("998877", "1234567890"),
    "https://business.facebook.com/settings/whatsapp-business-accounts/1234567890?business_id=998877"
  );
  assert.equal(portfolioUrl("998877"), "https://business.facebook.com/settings/?business_id=998877");
});

test("who owns a WhatsApp account is read safely from Meta's answer", () => {
  assert.deepEqual(
    readWabaOwner({
      id: "1234567890",
      name: "UMM Clothing",
      owner_business_info: { id: "998877", name: "Neuraxine" },
      on_behalf_of_business_info: { id: "998877", name: "Neuraxine" },
    }),
    { wabaName: "UMM Clothing", owner: { id: "998877", name: "Neuraxine" }, onBehalfOf: null }
  );
  assert.deepEqual(
    readWabaOwner({
      owner_business_info: { id: "1", name: "Agency" },
      on_behalf_of_business_info: { id: "2", name: "Client" },
    }),
    { wabaName: null, owner: { id: "1", name: "Agency" }, onBehalfOf: { id: "2", name: "Client" } }
  );
  assert.deepEqual(readWabaOwner(null), { wabaName: null, owner: null, onBehalfOf: null });
});
