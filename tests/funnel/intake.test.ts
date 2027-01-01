import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { parseMapsUrl } from "../../src/lib/funnel/maps-url.ts";
import { normaliseIndianMobile } from "../../src/lib/funnel/phone.ts";
import { parsePrefill } from "../../src/lib/funnel/prefill.ts";

describe("prefilled wa.me text", () => {
  it("reads a referral code and a Maps short link", () => {
    expect(parsePrefill("Get my free report REF-ab12 https://maps.app.goo.gl/xYz123")).toEqual({
      entryPoint: "referral",
      refCode: "REF-AB12",
      mapsUrl: "https://maps.app.goo.gl/xYz123",
      query: null,
    });
  });

  it("reads QR / IG / SALES codes", () => {
    expect(parsePrefill("Get my free report QR-PUNE01").entryPoint).toBe("qr");
    expect(parsePrefill("IG-SALON hi").entryPoint).toBe("instagram");
    expect(parsePrefill("SALES-RAHUL").entryPoint).toBe("sales");
  });

  it("keeps a business name + city as the query", () => {
    expect(parsePrefill("Hi, Glow Salon, Pune").query).toBe("Glow Salon, Pune");
  });

  it("plain greeting → nothing to look up", () => {
    expect(parsePrefill("Hi")).toEqual({ entryPoint: null, refCode: null, mapsUrl: null, query: null });
  });
});

describe("Maps URL parsing", () => {
  it("place name + coordinates", () => {
    expect(parseMapsUrl("https://www.google.com/maps/place/Glow+Salon/@18.5204,73.8567,17z/data=!3m1")).toEqual({
      name: "Glow Salon",
      lat: 18.5204,
      lng: 73.8567,
    });
  });

  it("explicit place ids", () => {
    expect(parseMapsUrl("https://www.google.com/maps/search/?api=1&query=Glow&query_place_id=ChIJabc").placeId).toBe(
      "ChIJabc"
    );
    expect(parseMapsUrl("https://maps.google.com/?q=place_id:ChIJxyz").placeId).toBe("ChIJxyz");
  });

  it("garbage → empty hint", () => {
    expect(parseMapsUrl("not a url")).toEqual({});
  });
});

describe("Indian mobile numbers", () => {
  for (const [input, expected] of [
    ["98765 43210", "919876543210"],
    ["+91 98765-43210", "919876543210"],
    ["09876543210", "919876543210"],
    ["919876543210", "919876543210"],
  ]) {
    it(`${input} → ${expected}`, () => expect(normaliseIndianMobile(input)).toBe(expected));
  }

  for (const input of ["12345", "5876543210", "+1 415 555 0100", ""]) {
    it(`rejects ${JSON.stringify(input)}`, () => expect(normaliseIndianMobile(input)).toBeNull());
  }
});
