import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fetchedKind, knowledgeSource } from "../src/lib/knowledge-import.ts";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";

test("a Google Doc, Sheet or Slides link is read through its plain-text export", () => {
  assert.deepEqual(knowledgeSource(`https://docs.google.com/document/d/${ID}/edit?usp=sharing`), {
    kind: "google-doc",
    url: `https://docs.google.com/document/d/${ID}/export?format=txt`,
    label: "Google Doc",
  });
  assert.equal(
    knowledgeSource(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`)?.url,
    `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=42`
  );
  assert.equal(
    knowledgeSource(`https://docs.google.com/presentation/d/${ID}/edit`)?.url,
    `https://docs.google.com/presentation/d/${ID}/export/txt`
  );
});

test("a Drive file link downloads the file; any other link is a web page", () => {
  assert.deepEqual(knowledgeSource(`https://drive.google.com/file/d/${ID}/view`), {
    kind: "drive-file",
    url: `https://drive.google.com/uc?export=download&id=${ID}`,
  });
  assert.equal(knowledgeSource("https://neurachat.in/pricing")?.kind, "page");
  assert.equal(knowledgeSource("ftp://example.com/x"), null);
  assert.equal(knowledgeSource("just words"), null);
});

test("what came back decides how it is read", () => {
  assert.equal(fetchedKind("text/html; charset=utf-8"), "html");
  assert.equal(fetchedKind("text/plain"), "text");
  assert.equal(fetchedKind("text/csv"), "text");
  assert.equal(fetchedKind("image/jpeg"), "media");
  assert.equal(fetchedKind("video/mp4"), "media");
  assert.equal(fetchedKind("application/pdf"), "pdf");
});
