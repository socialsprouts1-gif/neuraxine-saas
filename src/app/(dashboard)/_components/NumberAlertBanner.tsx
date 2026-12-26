import Link from "next/link";
import { PhoneOff } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { listConnections } from "@/lib/connections";
import { isCutOffMessage } from "@/lib/number-problems";

/**
 * Shown on every page while a WhatsApp number in this workspace has
 * stopped working.
 *
 * A number cut off on Meta's side used to show up only on the Numbers
 * screen, which nobody opens while things seem fine — so the first sign
 * was a customer asking why nobody answered. Renders nothing otherwise.
 */
export default async function NumberAlertBanner({ orgId }: { orgId: string }) {
  let broken: { id: string; number: string }[] = [];
  try {
    const connections = await listConnections(await createClient(), orgId);
    broken = connections
      .filter((connection) => connection.status === "active" && isCutOffMessage(connection.lastError))
      .map((connection) => ({
        id: connection.id,
        number: connection.displayPhoneNumber ?? "A WhatsApp number",
      }));
  } catch {
    // A banner must never take the page down with it.
    return null;
  }

  if (broken.length === 0) return null;

  const headline =
    broken.length === 1
      ? `${broken[0].number} has stopped working.`
      : `${broken.length} WhatsApp numbers have stopped working.`;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3 bg-[#F87171]/10 border-b border-[#F87171]/25">
      <PhoneOff className="w-4 h-4 text-[#F87171] flex-shrink-0" />
      <div className="text-sm flex-1 min-w-0">
        <span className="font-medium text-[#F87171]">{headline}</span>{" "}
        <span className="text-white/60">
          Customers who message {broken.length === 1 ? "it" : "them"} get no reply until it&apos;s fixed.
        </span>
      </div>
      <Link href="/numbers" className="text-sm font-medium text-[#F87171] underline underline-offset-2">
        See how to fix
      </Link>
    </div>
  );
}
