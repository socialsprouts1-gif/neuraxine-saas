import test from "node:test";
import assert from "node:assert/strict";
import { GUIDES, guideBySlug, guideSlugs, lengthLabel, timecode, totalMinutes } from "../src/lib/guides.ts";

// A handbook with a dead link or an empty section in it is worse than no
// handbook: the reader concludes the product is unfinished rather than
// that one page is. These check the things a proofread would miss.

test("every guide has a slug nothing else uses", () => {
  const slugs = guideSlugs();
  assert.equal(new Set(slugs).size, slugs.length);
});

test("slugs are URL-safe, because they are the address", () => {
  for (const slug of guideSlugs()) {
    assert.match(slug, /^[a-z0-9-]+$/, `${slug} would not survive a URL`);
  }
});

test("a guide can be found by its slug, and a wrong one returns null", () => {
  assert.equal(guideBySlug("how-it-works")?.title, "How Neura Chat works");
  assert.equal(guideBySlug("nope"), null);
  assert.equal(guideBySlug(""), null);
});

test("nothing is published empty", () => {
  for (const guide of GUIDES) {
    assert.ok(guide.title.trim(), `${guide.slug} has no title`);
    assert.ok(guide.summary.trim(), `${guide.slug} has no summary`);
    assert.ok(guide.blocks.length > 0, `${guide.slug} has no content`);
    assert.ok(guide.minutes > 0, `${guide.slug} claims to take no time to read`);
  }
});

test("no block is a heading with nothing under it", () => {
  for (const guide of GUIDES) {
    for (const block of guide.blocks) {
      switch (block.kind) {
        case "text":
        case "warn":
          assert.ok(block.body.trim().length > 20, `${guide.slug} has a stub paragraph`);
          break;
        case "flow":
          assert.ok(block.lanes.length >= 2, `${guide.slug} has a flow with one box`);
          block.lanes.forEach((lane) => assert.ok(lane.label.trim(), `${guide.slug} unlabelled lane`));
          break;
        case "steps":
          assert.ok(block.steps.length >= 2, `${guide.slug} has a one-step list`);
          block.steps.forEach((step) => {
            assert.ok(step.title.trim(), `${guide.slug} untitled step`);
            assert.ok(step.body.trim(), `${guide.slug} empty step`);
          });
          break;
        case "tips":
          assert.ok(block.tips.length >= 1, `${guide.slug} has an empty tip list`);
          block.tips.forEach((tip) => {
            assert.ok(tip.title.trim(), `${guide.slug} untitled tip`);
            assert.ok(tip.body.trim(), `${guide.slug} empty tip`);
          });
          break;
        case "compare":
          assert.ok(block.good.length > 0 && block.bad.length > 0, `${guide.slug} half a comparison`);
          break;
        case "table":
          assert.ok(block.head.length >= 2, `${guide.slug} has a one-column table`);
          block.rows.forEach((row) =>
            assert.equal(
              row.length,
              block.head.length,
              `${guide.slug} has a row that does not match its header`
            )
          );
          break;
      }
    }
  }
});

test("the 24-hour rule is covered, because it explains most failures", () => {
  // Named deliberately: this is the concept behind the errors people hit
  // most, and a handbook that omits it has missed its job.
  const guide = guideBySlug("the-24-hour-rule");
  assert.ok(guide);
  assert.match(JSON.stringify(guide), /template/i);
});

test("reading time is honest enough to add up", () => {
  assert.equal(
    totalMinutes(),
    GUIDES.reduce((sum, guide) => sum + guide.minutes, 0)
  );
  assert.ok(totalMinutes() > 0);
});

test("every flow mark is one the page knows how to draw", () => {
  // A lane asking for a mark that has no glyph renders as a blank box —
  // the kind of thing a proofread misses and a reader notices.
  const known = new Set([
    "whatsapp",
    "inbox",
    "bot",
    "sparkles",
    "clock",
    "lock",
    "send",
    "check",
    "ban",
    "question",
  ]);
  for (const guide of GUIDES) {
    for (const block of guide.blocks) {
      if (block.kind !== "flow") continue;
      for (const lane of block.lanes) {
        if (lane.mark) {
          assert.ok(known.has(lane.mark), `${guide.slug} asks for mark "${lane.mark}"`);
        }
      }
    }
  }
});

test("the two guides people start with carry marks, not bare dots", () => {
  for (const slug of ["how-it-works", "the-24-hour-rule"]) {
    const guide = guideBySlug(slug);
    assert.ok(guide, slug);
    const flows = guide.blocks.filter((block) => block.kind === "flow");
    assert.ok(flows.length > 0, `${slug} has no diagram`);
    for (const flow of flows) {
      assert.ok(
        flow.kind === "flow" && flow.lanes.every((lane) => lane.mark),
        `${slug} has a box with no mark`
      );
    }
  }
});

test("every icon is one the page knows how to render", () => {
  const known = new Set(["map", "clock", "split", "rocket", "lightbulb", "inbox", "bot", "play"]);
  for (const guide of GUIDES) {
    assert.ok(known.has(guide.icon), `${guide.slug} asks for an icon that does not exist`);
  }
});

test("the tour's chapters are in order and inside the film", () => {
  for (const guide of GUIDES) {
    for (const block of guide.blocks) {
      if (block.kind !== "video") continue;
      assert.ok(block.tracks.length > 0, `${guide.slug} has a video with no file`);
      assert.ok(block.chapters.length > 1, `${guide.slug} has a chapter list of one`);
      assert.equal(block.chapters[0].at, 0, `${guide.slug} does not start at the beginning`);
      block.chapters.forEach((chapter, index) => {
        assert.ok(chapter.label.trim(), `${guide.slug} has an unlabelled chapter`);
        assert.ok(chapter.at < block.seconds, `${guide.slug} points past the end of the film`);
        if (index > 0) {
          assert.ok(
            chapter.at > block.chapters[index - 1].at,
            `${guide.slug} has chapters out of order`
          );
        }
      });
    }
  }
});

test("every video the guides offer is actually published", async () => {
  // A chapter list in front of a 404 is worse than no video: the reader
  // concludes the product is broken rather than that one file is.
  const { existsSync } = await import("node:fs");
  for (const guide of GUIDES) {
    for (const block of guide.blocks) {
      if (block.kind !== "video") continue;
      for (const track of block.tracks) {
        for (const file of [track.src, track.poster]) {
          assert.match(file, /^\/[a-z0-9/._-]+$/, `${guide.slug}: "${file}" is not a public path`);
          assert.ok(
            existsSync(new URL("../public" + file, import.meta.url)),
            `${guide.slug} points at ${file}, which is not in public/`
          );
        }
      }
    }
  }
});

test("timecodes read the way a chapter list reads", () => {
  assert.equal(timecode(0), "0:00");
  assert.equal(timecode(9), "0:09");
  assert.equal(timecode(72), "1:12");
  assert.equal(timecode(180), "3:00");
  assert.equal(timecode(-5), "0:00");
});

test("a film is a watch and a page is a read", () => {
  const tour = guideBySlug("watch-the-tour");
  assert.ok(tour);
  assert.equal(lengthLabel(tour), "3 min watch");

  const page = guideBySlug("how-it-works");
  assert.ok(page);
  assert.match(lengthLabel(page), /min read$/);
});
