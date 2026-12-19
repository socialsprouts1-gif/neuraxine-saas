import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  CAROUSEL_LIMITS,
  buildCarouselComponent,
  cardsFromComponents,
  carouselSendComponent,
  emptyCard,
  validateCarousel,
  type CarouselButton,
  type CarouselCard,
} from "../src/lib/carousel.ts";

// Meta reviews a template for up to a day before refusing it, so every
// rule here is a rule somebody would otherwise learn tomorrow from a
// message that names no field.

function card(over: Partial<CarouselCard> = {}): CarouselCard {
  return {
    imageUrl: "https://example.com/villa.jpg",
    body: "2 & 3 BHK in Wagholi. Price {{1}}",
    samples: ["Rs 68,50,000"],
    urls: ["https://example.com/villa"],
    ...over,
  };
}

const viewButton: CarouselButton[] = [{ type: "URL", text: "View" }];

test("a sound carousel passes", () => {
  assert.deepEqual(validateCarousel([card(), card()], viewButton), []);
});

test("one card is not a carousel", () => {
  const errors = validateCarousel([card()], viewButton);
  assert.ok(errors.some((e) => /at least 2 cards/i.test(e)), errors.join(" | "));
});

test("eleven cards is one too many", () => {
  const many = Array.from({ length: CAROUSEL_LIMITS.cards + 1 }, () => card());
  const errors = validateCarousel(many, viewButton);
  assert.ok(errors.some((e) => e.includes("Meta allows 10")), errors.join(" | "));
});

test("a card body over 160 characters is caught before review", () => {
  const errors = validateCarousel([card({ body: "x".repeat(161), samples: [] }), card()], viewButton);
  assert.ok(errors.some((e) => /Card 1 is 161 characters/.test(e)), errors.join(" | "));
});

test("the card that is short of an example is named", () => {
  // Not "a variable has no example" — which card is the whole question
  // when there are eight of them.
  const errors = validateCarousel(
    [card(), card({ body: "From {{1}} to {{2}}", samples: ["Rs 10"] })],
    viewButton
  );
  assert.ok(errors.some((e) => /^Card 2: give an example/.test(e)), errors.join(" | "));
});

test("a gap in a card's variables is caught", () => {
  const errors = validateCarousel(
    [card(), card({ body: "Only {{2}} here", samples: ["x"] })],
    viewButton
  );
  assert.ok(errors.some((e) => /Card 2: variables must run/.test(e)), errors.join(" | "));
});

test("a link button with nowhere to go is caught per card", () => {
  const errors = validateCarousel([card(), card({ urls: [] })], viewButton);
  assert.ok(errors.some((e) => /Card 2: "View" has nowhere to go/.test(e)), errors.join(" | "));
});

test("a picture that is not a link is caught", () => {
  const errors = validateCarousel([card(), card({ imageUrl: "villa.jpg" })], viewButton);
  assert.ok(errors.some((e) => /Card 2's picture needs a link/.test(e)), errors.join(" | "));
});

test("a carousel with no buttons is refused", () => {
  const errors = validateCarousel([card(), card()], []);
  assert.ok(errors.some((e) => /needs a button/.test(e)), errors.join(" | "));
});

test("three buttons on a card is one too many", () => {
  const three: CarouselButton[] = [
    { type: "URL", text: "View" },
    { type: "QUICK_REPLY", text: "Book" },
    { type: "QUICK_REPLY", text: "Call" },
  ];
  const errors = validateCarousel([card({ urls: ["https://e.com/a"] }), card()], three);
  assert.ok(errors.some((e) => /At most 2 buttons/.test(e)), errors.join(" | "));
});

test("the built component is shaped the way Meta reads it", () => {
  const built = buildCarouselComponent([card(), card()], viewButton, ["handle-a", "handle-b"]);

  assert.equal(built.type, "CAROUSEL");
  assert.equal(built.cards.length, 2);

  const [header, body, buttons] = built.cards[0].components as Array<Record<string, unknown>>;
  assert.equal(header.type, "HEADER");
  assert.equal(header.format, "IMAGE");
  // The handle, never the URL: Meta does not fetch links at creation.
  assert.deepEqual(header.example, { header_handle: ["handle-a"] });

  assert.equal(body.type, "BODY");
  // body_text is an array of arrays. One level out and Graph answers with
  // a 400 that names nothing.
  assert.deepEqual(body.example, { body_text: [["Rs 68,50,000"]] });

  assert.equal(buttons.type, "BUTTONS");
  assert.deepEqual(buttons.buttons, [
    { type: "URL", text: "View", url: "https://example.com/villa" },
  ]);

  assert.deepEqual(
    (built.cards[1].components[0] as Record<string, unknown>).example,
    { header_handle: ["handle-b"] }
  );
});

test("a card with no variables carries no example", () => {
  // An empty body_text is not the same as none, and Meta rejects it.
  const plain = card({ body: "Open house this Sunday", samples: [] });
  const built = buildCarouselComponent([plain, plain], viewButton, ["a", "b"]);
  const body = built.cards[0].components[1] as Record<string, unknown>;
  assert.equal(body.text, "Open house this Sunday");
  assert.ok(!("example" in body), "a body with no variables must carry no example");
});

test("each card's own URL lands on its own button", () => {
  const built = buildCarouselComponent(
    [card({ urls: ["https://e.com/one"] }), card({ urls: ["https://e.com/two"] })],
    viewButton,
    ["a", "b"]
  );
  const first = (built.cards[0].components[2] as { buttons: Array<{ url: string }> }).buttons;
  const second = (built.cards[1].components[2] as { buttons: Array<{ url: string }> }).buttons;
  assert.equal(first[0].url, "https://e.com/one");
  assert.equal(second[0].url, "https://e.com/two");
});

test("sending carries the picture by link and indexes every card", () => {
  const sent = carouselSendComponent([card(), card({ imageUrl: "https://e.com/b.jpg" })]);

  assert.equal(sent.type, "carousel");
  const cards = sent.cards as Array<Record<string, unknown>>;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].card_index, 0);
  assert.equal(cards[1].card_index, 1);

  const header = (cards[1].components as Array<Record<string, unknown>>)[0];
  assert.deepEqual(header, {
    type: "header",
    // By link at send time, not by handle: that is what lets the pictures
    // change without the template going back for review.
    parameters: [{ type: "image", image: { link: "https://e.com/b.jpg" } }],
  });
});

test("sending falls back to the approved examples when given no values", () => {
  const sent = carouselSendComponent([card(), card()]);
  const body = (sent.cards as Array<{ components: Array<Record<string, unknown>> }>)[0]
    .components[1];
  assert.deepEqual(body.parameters, [{ type: "text", text: "Rs 68,50,000" }]);
});

test("sending uses the values given, per card", () => {
  const sent = carouselSendComponent([card(), card()], [["Rs 1 crore"], ["Rs 2 crore"]]);
  const cards = sent.cards as Array<{ components: Array<Record<string, unknown>> }>;
  assert.deepEqual(cards[0].components[1].parameters, [{ type: "text", text: "Rs 1 crore" }]);
  assert.deepEqual(cards[1].components[1].parameters, [{ type: "text", text: "Rs 2 crore" }]);
});

test("a card with no variables sends no body parameters", () => {
  // Sending an empty parameters array for a body with no placeholders is
  // a 132000 at send time, one per recipient.
  const plain = card({ body: "Open house this Sunday", samples: [] });
  const sent = carouselSendComponent([plain, plain]);
  const components = (sent.cards as Array<{ components: unknown[] }>)[0].components;
  assert.equal(components.length, 1, "only the header should be sent");
});

test("a carousel already at Meta is read back whole", () => {
  // A template built in WhatsApp Manager, or synced back after approval.
  const components = [
    { type: "BODY", text: "Our top properties" },
    {
      type: "CAROUSEL",
      cards: [
        {
          components: [
            { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://e.com/1.jpg"] } },
            { type: "BODY", text: "Villa {{1}}", example: { body_text: [["Rs 5cr"]] } },
            { type: "BUTTONS", buttons: [{ type: "URL", text: "View", url: "https://e.com/1" }] },
          ],
        },
        {
          components: [
            { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://e.com/2.jpg"] } },
            { type: "BODY", text: "Flat {{1}}", example: { body_text: [["Rs 1cr"]] } },
            { type: "BUTTONS", buttons: [{ type: "URL", text: "View", url: "https://e.com/2" }] },
          ],
        },
      ],
    },
  ];

  const { cards, buttons } = cardsFromComponents(components);
  assert.equal(cards.length, 2);
  assert.deepEqual(buttons, [{ type: "URL", text: "View" }]);
  assert.equal(cards[0].body, "Villa {{1}}");
  assert.deepEqual(cards[0].samples, ["Rs 5cr"]);
  assert.deepEqual(cards[1].urls, ["https://e.com/2"]);
});

test("the button row is taken once, not once per card", () => {
  // Meta guarantees every card matches, so reading them all would just
  // produce the same button twice and show two in the editor.
  const oneButton = {
    type: "BUTTONS",
    buttons: [{ type: "QUICK_REPLY", text: "Book" }],
  };
  const made = (text: string) => ({
    components: [
      { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://e.com/x.jpg"] } },
      { type: "BODY", text },
      oneButton,
    ],
  });

  const { buttons } = cardsFromComponents([
    { type: "CAROUSEL", cards: [made("one"), made("two"), made("three")] },
  ]);
  assert.equal(buttons.length, 1);
});

test("anything that is not a carousel reads as no cards, not as an error", () => {
  for (const input of [null, undefined, "", 42, [], [{ type: "BODY", text: "hello" }]]) {
    const { cards, buttons } = cardsFromComponents(input);
    assert.deepEqual(cards, []);
    assert.deepEqual(buttons, []);
  }
});

test("an empty card is empty", () => {
  const blank = emptyCard();
  assert.equal(blank.imageUrl, "");
  assert.equal(blank.body, "");
  assert.deepEqual(blank.samples, []);
  assert.deepEqual(blank.urls, []);
  // And it fails validation, rather than being submitted as a blank card.
  assert.ok(validateCarousel([blank, blank], viewButton).length > 0);
});
