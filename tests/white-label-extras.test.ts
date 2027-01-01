import { test } from "node:test";
import assert from "node:assert/strict";

import { letterIconSvg } from "../src/lib/brand.ts";
import { agencyEmailBrand, emailAddressOf, fromWithName } from "../src/lib/email-brand.ts";

const platform = {
  name: "Neura Chat",
  appUrl: "https://neurachat.in",
  supportEmail: "support@neurachat.in",
  logoUrl: "https://example.com/neura.png",
};

test("an agency's email carries its name, domain, logo and reply address", () => {
  const brand = agencyEmailBrand(platform, {
    name: "UMM Clothing",
    domain: "www.ummclothing.in",
    logoUrl: "https://example.com/umm.png",
    supportEmail: "help@ummclothing.in",
  });
  assert.equal(brand.name, "UMM Clothing");
  assert.equal(brand.appUrl, "https://www.ummclothing.in");
  assert.equal(brand.logoUrl, "https://example.com/umm.png");
  assert.equal(brand.supportEmail, "help@ummclothing.in");
});

test("blank agency fields never bring back the platform's logo", () => {
  const brand = agencyEmailBrand(platform, {
    name: "UMM",
    domain: null,
    logoUrl: "",
    supportEmail: "",
  });
  assert.equal(brand.logoUrl, null);
  assert.equal(brand.appUrl, platform.appUrl);
  assert.equal(brand.supportEmail, platform.supportEmail);
});

test("the From line keeps the verified address and swaps only the name", () => {
  assert.equal(emailAddressOf("Neura Chat <hello@neurachat.in>"), "hello@neurachat.in");
  assert.equal(emailAddressOf("hello@neurachat.in"), "hello@neurachat.in");
  assert.equal(fromWithName("Neura Chat <hello@neurachat.in>", "UMM Clothing"), '"UMM Clothing" <hello@neurachat.in>');
  assert.equal(fromWithName("hello@neurachat.in", 'Bad "<name>"'), '"Bad name" <hello@neurachat.in>');
  assert.equal(fromWithName("hello@neurachat.in", "   "), "hello@neurachat.in");
});

test("the letter icon uses the first letter and a readable ink", () => {
  const dark = letterIconSvg("ummclothing", "#0B3D2E");
  assert.match(dark, />U<\/text>/);
  assert.match(dark, /fill="#FFFFFF">U/);
  const light = letterIconSvg("zebra", "#F5F5A0");
  assert.match(light, /fill="#0D110D">Z/);
  // A bad colour falls back rather than breaking the SVG.
  assert.match(letterIconSvg("<script>", "red"), /fill="#00C27A"/);
  assert.doesNotMatch(letterIconSvg("<b>", "#000000"), /<b>/);
});
