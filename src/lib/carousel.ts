// A catalog in a WhatsApp message: one note, then cards you swipe.
//
// Meta calls it a carousel template. It is one ordinary message bubble
// followed by up to ten cards, each with a picture, a couple of lines and
// a button — which is what a property list, a menu, a price list or a new
// arrivals post actually wants to be. Sending the same thing as ten
// separate images is ten notifications and no buttons.
//
// The rules below are not ours. Meta reviews a template for up to a day
// and then refuses it, so every one of them is worth catching here, on a
// form, in words — rather than as "Invalid parameter (code 100)" tomorrow
// morning with no field named.
//
// The rule that catches everybody: **every card must be built the same
// way**. Same header format, same number of buttons, same button types in
// the same order. A carousel whose second card has an extra button is
// rejected as a whole. So this model does not let cards disagree: the
// button row is defined once for the carousel, and a card only carries
// what is genuinely its own — its picture, its words, and where its
// button points.
//
// Pure, and tested. Nothing here talks to Meta.

/** One button, as every card in the carousel will carry it. */
export interface CarouselButton {
  /**
   * A link, or a reply that comes back to the bot.
   *
   * Meta also allows PHONE_NUMBER on a card, left out on purpose: a
   * carousel is a list of things, and "call us" repeated on all ten cards
   * is the same button ten times.
   */
  type: "URL" | "QUICK_REPLY";
  /** Shared by every card — Meta compares the structure, not the words. */
  text: string;
}

/** One card. Only the parts that differ from card to card live here. */
export interface CarouselCard {
  /**
   * The picture, as a publicly reachable link.
   *
   * Meta downloads it itself at review time, so a signed URL or a file
   * behind a login fails with a message about the template rather than
   * about the link.
   */
  imageUrl: string;
  /** Up to 160 characters, with its own {{1}}, {{2}} if it needs them. */
  body: string;
  /** One example per {{n}} in this card's body, in order. */
  samples: string[];
  /**
   * Where each URL button on this card points, in button order.
   *
   * This is the per-card half of a shared button: every card has a
   * button labelled "View", and each one opens a different property.
   * Quick replies have no URL, and their slot here is ignored.
   */
  urls: string[];
}

export const CAROUSEL_LIMITS = {
  /** Meta's own ceiling. */
  cards: 10,
  /** The smallest carousel that is still a carousel. */
  minCards: 2,
  /** A card body is a caption, not a message. */
  cardBody: 160,
  cardButtons: 2,
  buttonText: 25,
} as const;

/** An empty card, for the builder's Add button. */
export function emptyCard(): CarouselCard {
  return { imageUrl: "", body: "", samples: [], urls: [] };
}

/** The {{1}}, {{2}} … in a string, in the order they appear. */
function variablesIn(text: string): number[] {
  const found: number[] = [];
  for (const match of text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) {
    const index = Number(match[1]);
    if (!found.includes(index)) found.push(index);
  }
  return found.sort((a, b) => a - b);
}

/**
 * Everything Meta would refuse, in the words of somebody filling a form.
 *
 * Returns one message per problem rather than stopping at the first: a
 * person fixing a carousel of eight cards should see all of it at once,
 * not discover a new error on every submit.
 */
export function validateCarousel(
  cards: CarouselCard[],
  buttons: CarouselButton[]
): string[] {
  const errors: string[] = [];

  if (cards.length < CAROUSEL_LIMITS.minCards) {
    errors.push(
      `A carousel needs at least ${CAROUSEL_LIMITS.minCards} cards — with one there is nothing to swipe.`
    );
  }
  if (cards.length > CAROUSEL_LIMITS.cards) {
    errors.push(`${cards.length} cards; Meta allows ${CAROUSEL_LIMITS.cards}.`);
  }

  if (buttons.length === 0) {
    errors.push("Every card needs a button — without one a card is a picture nobody can act on.");
  }
  if (buttons.length > CAROUSEL_LIMITS.cardButtons) {
    errors.push(`At most ${CAROUSEL_LIMITS.cardButtons} buttons per card.`);
  }

  buttons.forEach((button, index) => {
    const label = button.text.trim();
    if (!label) errors.push(`Button ${index + 1} needs a label.`);
    else if (label.length > CAROUSEL_LIMITS.buttonText) {
      errors.push(`"${label}" is over ${CAROUSEL_LIMITS.buttonText} characters.`);
    }
  });

  const urlButtons = buttons.filter((button) => button.type === "URL");

  cards.forEach((card, index) => {
    const where = `Card ${index + 1}`;

    if (!card.imageUrl.trim()) {
      errors.push(`${where} needs a picture.`);
    } else if (!/^https?:\/\/\S+$/i.test(card.imageUrl.trim())) {
      errors.push(`${where}'s picture needs a link starting with https://`);
    }

    const body = card.body.trim();
    if (!body) {
      errors.push(`${where} needs some words under the picture.`);
    } else if (body.length > CAROUSEL_LIMITS.cardBody) {
      errors.push(
        `${where} is ${body.length} characters; a card allows ${CAROUSEL_LIMITS.cardBody}.`
      );
    }

    // Meta requires {{1}}..{{n}} with no gaps, per card.
    const used = variablesIn(body);
    used.forEach((value, position) => {
      if (value !== position + 1) {
        errors.push(
          `${where}: variables must run 1, 2, 3 with no gaps — found {{${value}}} where {{${position + 1}}} was expected.`
        );
      }
    });

    const filled = card.samples.filter((sample) => sample.trim()).length;
    if (used.length > filled) {
      errors.push(`${where}: give an example for each variable (${filled} of ${used.length}).`);
    }

    urlButtons.forEach((button, position) => {
      const url = (card.urls[position] ?? "").trim();
      if (!url) {
        errors.push(`${where}: "${button.text.trim() || "the link button"}" has nowhere to go.`);
      } else if (!/^https?:\/\/\S+$/i.test(url)) {
        errors.push(`${where}: "${button.text.trim()}" needs a link starting with https://`);
      }
    });
  });

  return errors;
}

// ---------------------------------------------------------------------
// Creating the template.

export interface CarouselComponent {
  type: "CAROUSEL";
  cards: Array<{ components: Array<Record<string, unknown>> }>;
}

/**
 * The CAROUSEL component as Meta wants it at creation time.
 *
 * `handles` are from the Resumable Upload API, one per card, in card
 * order — Meta will not fetch a picture from a link here, the same way it
 * will not for an ordinary media header. A missing handle falls back to
 * the card's URL, which Meta refuses; that is deliberate, because a
 * carousel submitted with one card's picture silently dropped is worse
 * than one refused outright.
 */
export function buildCarouselComponent(
  cards: CarouselCard[],
  buttons: CarouselButton[],
  handles: string[]
): CarouselComponent {
  return {
    type: "CAROUSEL",
    cards: cards.map((card, index) => {
      const components: Array<Record<string, unknown>> = [
        {
          type: "HEADER",
          format: "IMAGE",
          example: { header_handle: [handles[index] ?? card.imageUrl.trim()] },
        },
      ];

      const body = card.body.trim();
      const used = variablesIn(body);
      const bodyComponent: Record<string, unknown> = { type: "BODY", text: body };
      if (used.length > 0) {
        bodyComponent.example = {
          body_text: [card.samples.slice(0, used.length).map((s) => s.trim() || "example")],
        };
      }
      components.push(bodyComponent);

      let urlPosition = 0;
      components.push({
        type: "BUTTONS",
        buttons: buttons.map((button) => {
          if (button.type === "URL") {
            const url = (card.urls[urlPosition] ?? "").trim();
            urlPosition += 1;
            return { type: "URL", text: button.text.trim(), url };
          }
          return { type: "QUICK_REPLY", text: button.text.trim() };
        }),
      });

      return { components };
    }),
  };
}

// ---------------------------------------------------------------------
// Sending it.

/**
 * The carousel half of a send, one entry per card.
 *
 * The picture goes by link here, not by handle: at send time Meta fetches
 * it like any other media message. So the cards can show today's stock
 * without the template going back for review — only the words and the
 * buttons are fixed by the approval.
 *
 * `values` is the per-card body variables; leaving it out sends the
 * examples the template was approved with, which for a catalog is
 * normally exactly right.
 */
export function carouselSendComponent(
  cards: CarouselCard[],
  values?: string[][]
): Record<string, unknown> {
  return {
    type: "carousel",
    cards: cards.map((card, index) => {
      const components: Array<Record<string, unknown>> = [
        {
          type: "header",
          parameters: [{ type: "image", image: { link: card.imageUrl.trim() } }],
        },
      ];

      const used = variablesIn(card.body);
      if (used.length > 0) {
        const given = values?.[index] ?? card.samples;
        components.push({
          type: "body",
          parameters: used.map((_, position) => ({
            type: "text",
            text: (given[position] ?? card.samples[position] ?? "").trim(),
          })),
        });
      }

      return { card_index: index, components };
    }),
  };
}

// ---------------------------------------------------------------------
// Reading one back.

/**
 * The cards inside a template that already exists at Meta.
 *
 * A carousel built in WhatsApp Manager, or one this app submitted and
 * then synced back, arrives as the components array Meta stores. Reading
 * it here means such a template can be previewed and sent without being
 * rebuilt — and that a template this app did not create is not shown as
 * empty.
 *
 * Deliberately forgiving: anything it cannot make sense of comes back as
 * no cards, which the screen renders as "created in WhatsApp Manager"
 * rather than as an error.
 */
export function cardsFromComponents(components: unknown): {
  cards: CarouselCard[];
  buttons: CarouselButton[];
} {
  const empty = { cards: [], buttons: [] };
  if (!Array.isArray(components)) return empty;

  const carousel = components.find(
    (component) =>
      component &&
      typeof component === "object" &&
      String((component as { type?: unknown }).type).toUpperCase() === "CAROUSEL"
  ) as { cards?: unknown } | undefined;

  if (!carousel || !Array.isArray(carousel.cards)) return empty;

  const buttons: CarouselButton[] = [];
  const cards: CarouselCard[] = [];

  for (const raw of carousel.cards) {
    const parts = (raw as { components?: unknown })?.components;
    if (!Array.isArray(parts)) continue;

    const card = emptyCard();

    for (const part of parts) {
      const piece = part as { type?: unknown; text?: unknown; buttons?: unknown; example?: unknown };
      const type = String(piece.type ?? "").toUpperCase();

      if (type === "HEADER") {
        const handle = (piece.example as { header_handle?: unknown })?.header_handle;
        if (Array.isArray(handle) && typeof handle[0] === "string") card.imageUrl = handle[0];
      } else if (type === "BODY") {
        if (typeof piece.text === "string") card.body = piece.text;
        const example = (piece.example as { body_text?: unknown })?.body_text;
        if (Array.isArray(example) && Array.isArray(example[0])) {
          card.samples = example[0].map((value) => String(value));
        }
      } else if (type === "BUTTONS" && Array.isArray(piece.buttons)) {
        piece.buttons.forEach((entry, position) => {
          const button = entry as { type?: unknown; text?: unknown; url?: unknown };
          const kind = String(button.type ?? "").toUpperCase() === "URL" ? "URL" : "QUICK_REPLY";
          // The button row is the carousel's, so it is taken from the
          // first card and the rest are assumed to match — which Meta
          // guarantees, because it refuses carousels where they do not.
          if (buttons.length <= position) {
            buttons.push({ type: kind, text: String(button.text ?? "") });
          }
          if (kind === "URL") card.urls.push(String(button.url ?? ""));
        });
      }
    }

    cards.push(card);
  }

  return { cards, buttons };
}
