import "server-only";
import { MetaApiError, sendMediaMessage } from "@/lib/meta-whatsapp";
import { describeMetaError } from "@/lib/meta-errors";
import { itemCaption, itemPhotos, photoBatch, type PhotoItem } from "@/lib/human-chat";
import type { OrgConnection, RunnerClient } from "@/lib/whatsapp-send";
import type { Product } from "@/types/portal";
import type { MediaSet } from "@/lib/assistant-media";

// The AI agent showing a customer an item: its photos, with the details
// under them, the way a salesperson on WhatsApp sends the car you asked
// about.
//
// Products are the stock list. Only what is switched on and not sold out
// is offered — a car that went yesterday is the one a customer will
// definitely ask to come and see.

/** How many items the agent is told about. Past this the prompt is a catalogue nobody reads. */
const ITEM_LIMIT = 60;

/**
 * Everything the agent may show, newest first.
 *
 * select("*") rather than a column list: it keeps working, with no extra
 * photos, on a database where the photos column has not been added yet.
 */
export async function loadPhotoItems(supabase: RunnerClient, orgId: string): Promise<PhotoItem[]> {
  const { data, error } = await supabase
    .from("products")
    .select("*")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error || !data) {
    if (error) console.error("Could not load products for the assistant", error);
    return [];
  }

  return (data as Product[])
    .filter((product) => product.stock !== 0)
    .map((product) => ({
      id: product.id,
      name: product.name,
      priceCents: product.price_cents,
      currency: product.currency,
      details: product.description ?? "",
      photos: itemPhotos(product.image_url, product.photo_urls),
    }))
    .filter((item) => item.photos.length > 0)
    .slice(0, ITEM_LIMIT);
}

/**
 * Sends an item's photos, the details as the first one's caption.
 *
 * In order and one at a time, so they arrive in the order the business
 * put them. Stops at the first refusal rather than sending a half-set
 * with the caption missing. Never throws.
 */
export async function sendItemPhotos({
  supabase,
  connection,
  conversationId,
  toWaId,
  item,
  more,
}: {
  supabase: RunnerClient;
  connection: OrgConnection;
  conversationId: string;
  toWaId: string;
  item: PhotoItem;
  more: boolean;
}): Promise<{ sent: number; error: string | null }> {
  const batch = photoBatch(item.photos, more);
  if (batch.length === 0) {
    return { sent: 0, error: more ? `No more photos of ${item.name}.` : `${item.name} has no photos.` };
  }

  const caption = more ? "" : itemCaption(item);
  let sent = 0;

  for (const [index, link] of batch.entries()) {
    const withCaption = index === 0 && caption ? caption : "";
    try {
      const result = await sendMediaMessage(
        connection.phoneNumberId,
        toWaId,
        "image",
        link,
        connection.accessToken,
        withCaption ? { caption: withCaption } : {}
      );

      const { error } = await supabase.from("messages").insert({
        conversation_id: conversationId,
        direction: "outbound",
        type: "image",
        content: { link, caption: withCaption },
        wa_message_id: result.messages[0]?.id ?? null,
        status: "sent",
      });
      if (error) console.error("Sent a photo but failed to log it", error);
      sent += 1;
    } catch (error) {
      const message =
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : error instanceof Error
            ? error.message
            : "Unknown send failure";
      return { sent, error: `Photo ${index + 1} of ${item.name} did not send: ${message}` };
    }
  }

  await supabase
    .from("conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversationId);

  return { sent, error: null };
}

/**
 * Sends one of the assistant's own photo-and-video sets, in the order the
 * business arranged it, the caption under the first file. Same rules as
 * the item photos: one at a time, stop at the first refusal, never throw.
 */
export async function sendMediaSet({
  supabase,
  connection,
  conversationId,
  toWaId,
  set,
}: {
  supabase: RunnerClient;
  connection: OrgConnection;
  conversationId: string;
  toWaId: string;
  set: MediaSet;
}): Promise<{ sent: number; error: string | null }> {
  let sent = 0;

  for (const [index, file] of set.files.entries()) {
    const caption = index === 0 && set.caption ? set.caption : "";
    try {
      const result = await sendMediaMessage(
        connection.phoneNumberId,
        toWaId,
        file.kind,
        file.url,
        connection.accessToken,
        caption ? { caption } : {}
      );

      const { error } = await supabase.from("messages").insert({
        conversation_id: conversationId,
        direction: "outbound",
        type: file.kind,
        content: { link: file.url, caption },
        wa_message_id: result.messages[0]?.id ?? null,
        status: "sent",
      });
      if (error) console.error("Sent a file but failed to log it", error);
      sent += 1;
    } catch (error) {
      const message =
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : error instanceof Error
            ? error.message
            : "Unknown send failure";
      const what = file.kind === "video" ? "Video" : "Photo";
      return { sent, error: `${what} ${index + 1} of ${set.title} did not send: ${message}` };
    }
  }

  await supabase
    .from("conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversationId);

  return { sent, error: null };
}
