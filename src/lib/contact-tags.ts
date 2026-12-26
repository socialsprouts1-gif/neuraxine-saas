import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/** Every tag in use on this workspace's contacts, for pickers. */
export async function workspaceTags(
  supabase: SupabaseClient<Database>,
  orgId: string
): Promise<string[]> {
  const { data } = await supabase
    .from("contacts")
    .select("tags")
    .eq("org_id", orgId)
    .limit(5000);
  const seen = new Map<string, string>();
  for (const row of data ?? []) {
    for (const tag of row.tags ?? []) {
      const clean = tag.trim();
      if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The workspace's other live chatbots and assistants, and who each answers. */
export async function otherBots(
  supabase: SupabaseClient<Database>,
  orgId: string,
  exclude: { kind: "assistant" | "chatbot"; id: string }
): Promise<Array<{ kind: "assistant" | "chatbot"; name: string; audience: unknown }>> {
  const [assistants, chatbots] = await Promise.all([
    supabase.from("ai_assistants").select("id, name, reply_audience").eq("org_id", orgId).eq("is_active", true),
    supabase.from("chatbot_flows").select("id, name, reply_audience").eq("org_id", orgId).eq("is_active", true),
  ]);
  // Before update 49 the column is missing and both fail: show nothing
  // rather than break the page.
  return [
    ...(assistants.data ?? [])
      .filter((row) => !(exclude.kind === "assistant" && row.id === exclude.id))
      .map((row) => ({ kind: "assistant" as const, name: row.name, audience: row.reply_audience })),
    ...(chatbots.data ?? [])
      .filter((row) => !(exclude.kind === "chatbot" && row.id === exclude.id))
      .map((row) => ({ kind: "chatbot" as const, name: row.name, audience: row.reply_audience })),
  ];
}
