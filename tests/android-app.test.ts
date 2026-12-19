import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// The Android app and the website have to agree on four things, and when
// they disagree nothing errors — the app just opens with a browser
// address bar across the top, or opens on a page that does not exist,
// and nobody finds out until a customer sends a screenshot. These are the
// checks a proofread misses.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const gradle = read("android/app/build.gradle.kts");
const manifestXml = read("android/app/src/main/AndroidManifest.xml");
const strings = read("android/app/src/main/res/values/strings.xml");
const links = JSON.parse(read("public/.well-known/assetlinks.json")) as Array<{
  relation: string[];
  target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
}>;

const applicationId = gradle.match(/applicationId\s*=\s*"([^"]+)"/)?.[1];
const launchUrl = strings.match(/name="launchUrl"[^>]*>([^<]+)</)?.[1];

test("the site vouches for exactly the app that is built", () => {
  assert.ok(applicationId, "no applicationId in android/app/build.gradle.kts");
  const statement = links.find((entry) =>
    entry.relation.includes("delegate_permission/common.handle_all_urls")
  );
  assert.ok(statement, "assetlinks.json has no handle_all_urls statement");
  assert.equal(statement.target.namespace, "android_app");
  assert.equal(statement.target.package_name, applicationId);
});

test("every fingerprint is a SHA-256 in the form Google expects", () => {
  // Upper-case hex pairs joined by colons. A lower-case or unseparated
  // fingerprint is silently treated as a different key.
  for (const entry of links) {
    assert.ok(entry.target.sha256_cert_fingerprints.length > 0, "no fingerprints at all");
    for (const print of entry.target.sha256_cert_fingerprints) {
      assert.match(print, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, `malformed fingerprint ${print}`);
    }
  }
});

test("the app opens www.neurachat.in, the host that serves assetlinks.json", () => {
  // The bare domain redirects to www, and Android will not verify a host
  // whose assetlinks.json sits behind a redirect.
  assert.ok(launchUrl, "no launchUrl in strings.xml");
  const url = new URL(launchUrl.trim());
  assert.equal(url.protocol, "https:");
  assert.equal(url.host, "www.neurachat.in");

  const hosts = [...manifestXml.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hosts, ["www.neurachat.in"], "the app claims links for a host it cannot verify");
  // Android string resources escape every quote, so the statement reads
  // site\": \"https://… in the file.
  assert.match(strings, /site\\": \\"https:\/\/www\.neurachat\.in\\"/);
});

test("the page the app opens on exists", () => {
  // Both start pages are checked against a real page, not a redirect: a
  // redirect works until the page it points at moves, and then the app
  // opens on a 404.
  const path = new URL(launchUrl!.trim()).pathname;
  assert.equal(path, "/overview");
  assert.ok(existsSync(new URL("../src/app/(dashboard)/overview/page.tsx", import.meta.url)));

  const webManifest = read("src/app/manifest.ts");
  const start = webManifest.match(/start_url:\s*"([^"]+)"/)?.[1];
  assert.equal(start, "/overview", "the web manifest opens installs somewhere else");
});

test("the signing key is never committed", () => {
  const ignore = read("android/.gitignore");
  for (const pattern of ["*.jks", "*.keystore"]) {
    assert.ok(ignore.includes(pattern), `android/.gitignore does not exclude ${pattern}`);
  }
  assert.ok(!/storePassword\s*=\s*"/.test(gradle), "a keystore password is written into the build file");
});
