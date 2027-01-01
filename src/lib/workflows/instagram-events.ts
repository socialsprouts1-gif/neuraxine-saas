// Story replies and story mentions, read out of an Instagram delivery.
//
// The direct-message parser drops anything without text, which is right
// for a chatbot — a story mention has nothing to answer — and wrong for a
// flow, where "somebody mentioned us" is the whole event. A story reply
// does carry text, and arrives as an ordinary message with the story
// attached; it is recognised here so a flow can start from it.
//
// Pure, so the shapes are tested against Instagram's own examples.

export interface StoryEvent {
  kind: "story_reply" | "story_mention";
  messageId: string;
  fromId: string;
  toId: string;
  /** What they wrote. Empty for a mention. */
  text: string;
  storyId: string | null;
  storyUrl: string | null;
}

export function parseStoryEvents(entry: { messaging?: Record<string, unknown>[] }): StoryEvent[] {
  const out: StoryEvent[] = [];

  for (const item of entry.messaging ?? []) {
    const message = item.message as
      | {
          mid?: string;
          text?: string;
          is_echo?: boolean;
          is_deleted?: boolean;
          reply_to?: { story?: { id?: string; url?: string } };
          attachments?: { type?: string; payload?: { url?: string } }[];
        }
      | undefined;
    if (!message || message.is_echo || message.is_deleted || !message.mid) continue;

    const fromId = (item.sender as { id?: string } | undefined)?.id;
    const toId = (item.recipient as { id?: string } | undefined)?.id;
    if (!fromId || !toId) continue;

    const story = message.reply_to?.story;
    if (story) {
      out.push({
        kind: "story_reply",
        messageId: message.mid,
        fromId,
        toId,
        text: typeof message.text === "string" ? message.text.trim() : "",
        storyId: story.id ?? null,
        storyUrl: story.url ?? null,
      });
      continue;
    }

    const mention = (message.attachments ?? []).find((attachment) => attachment?.type === "story_mention");
    if (mention) {
      out.push({
        kind: "story_mention",
        messageId: message.mid,
        fromId,
        toId,
        text: "",
        storyId: null,
        storyUrl: mention.payload?.url ?? null,
      });
    }
  }

  return out;
}
