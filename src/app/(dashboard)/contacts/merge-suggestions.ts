import type { createClient } from "@/lib/supabase/server";
import { renderMessageBody } from "@/lib/message-preview";
import {
  mergeSuggestions,
  phoneDigits,
  phonesInText,
  type MergeContact,
  type MergeSuggestion,
} from "@/lib/contact-merge";

type Client = Awaited<ReturnType<typeof createClient>>;

const COLUMNS = "id, wa_id, ig_user_id, ig_username, name, email, created_at";

/**
 * Pairs worth asking "is this the same person?" about, for the Contacts
 * page. Only Instagram-only contacts are looked at, and only the WhatsApp
 * contacts that could match one of them are loaded, so a workspace with
 * fifty thousand WhatsApp contacts costs the same as one with fifty.
 * Never throws: suggestions are a nicety, and a failed one is none.
 */
export async function loadMergeSuggestions(
  supabase: Client,
  orgId: string,
): Promise<MergeSuggestion[]> {
  try {
    const { data: igRows } = await supabase
      .from("contacts")
      .select(COLUMNS)
      .eq("org_id", orgId)
      .like("wa_id", "ig:%")
      .not("ig_user_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(300);
    const instagram = (igRows ?? []) as MergeContact[];
    if (instagram.length === 0) return [];

    // Numbers they typed into an Instagram chat.
    const [{ data: chats }, { data: said }, { data: dismissedRows }] = await Promise.all([
      supabase
        .from("conversations")
        .select("id, contact_id")
        .eq("org_id", orgId)
        .eq("channel", "instagram")
        .limit(1000),
      supabase
        .from("messages")
        .select("conversation_id, type, content")
        .eq("org_id", orgId)
        .eq("channel", "instagram")
        .eq("direction", "inbound")
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase.from("contact_merge_dismissed").select("pair_key").eq("org_id", orgId),
    ]);

    const contactOf = new Map((chats ?? []).map((chat) => [chat.id, chat.contact_id]));
    const phonesById = new Map<string, string[]>();
    for (const message of said ?? []) {
      const contactId = contactOf.get(message.conversation_id);
      if (!contactId) continue;
      const body = renderMessageBody(
        message.type,
        (message.content ?? {}) as Record<string, unknown>,
      );
      const found = phonesInText(body);
      if (found.length) phonesById.set(contactId, [...(phonesById.get(contactId) ?? []), ...found]);
    }

    // The WhatsApp contacts that could be one of them: by number, email
    // or name. Each list capped, so the request stays a sensible size.
    const lastTen = [
      ...new Set([...phonesById.values()].flat().map((phone) => phoneDigits(phone).slice(-10))),
    ]
      .filter((digits) => digits.length === 10)
      .slice(0, 60);
    const emails = [
      ...new Set(
        instagram
          .map((contact) => contact.email?.trim())
          .filter((email): email is string => Boolean(email))
          .flatMap((email) => [email, email.toLowerCase()]),
      ),
    ].slice(0, 100);
    const names = [
      ...new Set(
        instagram
          .map((contact) => contact.name?.trim())
          .filter((name): name is string => Boolean(name && name.split(/\s+/).length >= 2)),
      ),
    ].slice(0, 100);

    const whatsappOnly = () =>
      supabase
        .from("contacts")
        .select(COLUMNS)
        .eq("org_id", orgId)
        .not("wa_id", "like", "ig:%")
        .is("ig_user_id", null);

    const [byPhone, byEmail, byName] = await Promise.all([
      lastTen.length
        ? whatsappOnly()
            .or(lastTen.map((digits) => `wa_id.like.*${digits}`).join(","))
            .limit(200)
        : Promise.resolve({ data: [] }),
      emails.length ? whatsappOnly().in("email", emails).limit(200) : Promise.resolve({ data: [] }),
      names.length ? whatsappOnly().in("name", names).limit(200) : Promise.resolve({ data: [] }),
    ]);

    const candidates = new Map<string, MergeContact>();
    for (const row of [...(byPhone.data ?? []), ...(byEmail.data ?? []), ...(byName.data ?? [])]) {
      candidates.set((row as MergeContact).id, row as MergeContact);
    }
    if (candidates.size === 0) return [];

    const dismissed = new Set((dismissedRows ?? []).map((row) => row.pair_key));
    return mergeSuggestions([...instagram, ...candidates.values()], phonesById, dismissed).slice(
      0,
      20,
    );
  } catch {
    return [];
  }
}
