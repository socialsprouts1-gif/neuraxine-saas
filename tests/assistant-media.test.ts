import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  describeFiles,
  driveFileId,
  fileProblem,
  kindFromLink,
  mediaInstructions,
  mediaKindFor,
  readMediaLibrary,
  readMediaRequest,
} from "../src/lib/assistant-media.ts";

const LIBRARY = [
  {
    id: "tour",
    title: "Showroom tour",
    note: "when they ask where we are or what the showroom looks like",
    caption: "Come visit us!",
    files: [
      { url: "https://x.supabase.co/storage/v1/object/public/media/o/tour.mp4", kind: "video" },
      { url: "https://x.supabase.co/storage/v1/object/public/media/o/front.jpg", kind: "image" },
    ],
  },
  { id: "price", title: "Price list", note: "", caption: "", files: [{ url: "https://x/p.png", kind: "image" }] },
];

test("the saved library is read safely, whatever the column holds", () => {
  assert.deepEqual(readMediaLibrary(null), []);
  assert.deepEqual(readMediaLibrary("nonsense"), []);
  const sets = readMediaLibrary([
    ...LIBRARY,
    // Dropped: no files, a non-https link, a duplicate title.
    { title: "Empty", files: [] },
    { title: "Bad link", files: [{ url: "javascript:alert(1)", kind: "image" }] },
    { title: "price list", files: [{ url: "https://x/q.png", kind: "image" }] },
  ]);
  assert.deepEqual(
    sets.map((set) => set.title),
    ["Showroom tour", "Price list"]
  );
  assert.equal(sets[0].files[0].kind, "video");
  assert.equal(describeFiles(sets[0].files), "1 photo and 1 video");
});

test("the assistant is told what it can send and how", () => {
  const prompt = mediaInstructions(readMediaLibrary(LIBRARY));
  assert.match(prompt, /- Showroom tour \(1 photo and 1 video\) — when they ask where we are/);
  assert.match(prompt, /\[\[send: exact name\]\]/);
  assert.equal(mediaInstructions([]), "");
});

test("the set it asked for is matched to a real one, and the marker never reaches the customer", () => {
  const titles = ["Showroom tour", "Price list"];
  assert.deepEqual(readMediaRequest("Here you go! [[send: showroom tour]]", titles), {
    text: "Here you go!",
    title: "Showroom tour",
  });
  // "price" names one set, so it is that one.
  assert.equal(readMediaRequest("[[send: price]]", titles).title, "Price list");
  // A set that does not exist sends nothing, and still leaves no marker.
  assert.deepEqual(readMediaRequest("Sure [[send: brochure]]", titles), { text: "Sure", title: null });
});

test("Google Drive share links give their file id, other links do not", () => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  assert.equal(driveFileId(`https://drive.google.com/file/d/${id}/view?usp=sharing`), id);
  assert.equal(driveFileId(`https://drive.google.com/open?id=${id}`), id);
  assert.equal(driveFileId(`https://drive.google.com/uc?export=download&id=${id}`), id);
  assert.equal(driveFileId(`https://example.com/file/d/${id}/view`), null);
  assert.equal(driveFileId("not a link"), null);
});

test("only what WhatsApp accepts can be added, with a reason when not", () => {
  assert.equal(mediaKindFor("image/jpeg"), "image");
  assert.equal(mediaKindFor("video/mp4; codecs=avc1"), "video");
  assert.equal(mediaKindFor("video/quicktime"), null);
  assert.equal(fileProblem("a.jpg", "image/jpeg", 1_000_000), null);
  assert.match(fileProblem("a.mov", "video/quicktime", 1_000) ?? "", /not an MP4/);
  assert.match(fileProblem("big.mp4", "video/mp4", 20 * 1024 * 1024) ?? "", /over 16 MB/);
  assert.match(fileProblem("big.png", "image/png", 6 * 1024 * 1024) ?? "", /over 5 MB/);
  assert.equal(kindFromLink("https://cdn.example.com/clip.mp4?x=1"), "video");
  assert.equal(kindFromLink("https://cdn.example.com/pic"), "image");
});
