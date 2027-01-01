"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/primitives";
import { withinWindow } from "@/lib/team-assistant";
import { unlinkWhatsapp } from "./actions";

interface Row {
  userId: string;
  name: string;
  role: string;
  connected: boolean;
  lastInboundAt: string | null;
}

/** Who on the team can use the WhatsApp assistant, and who can be alerted right now. */
export default function TeamList({
  members,
  meId,
  isAdmin,
  now,
}: {
  members: Row[];
  meId: string;
  isAdmin: boolean;
  now: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <Card className="p-5">
      <h2 className="text-[15px] font-semibold">Team on WhatsApp</h2>
      <p className="mt-1 text-[12.5px] text-white/50">
        Each person connects their own number from this page.
      </p>
      <ul className="mt-4 space-y-3">
        {members.map((member) => {
          const reachable = member.connected && withinWindow(member.lastInboundAt, now);
          return (
            <li key={member.userId} className="flex items-center gap-3">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  reachable ? "bg-accent" : member.connected ? "bg-[#FACC15]" : "bg-white/20"
                }`}
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0">
                <p className="text-[13.5px] truncate">
                  {member.name}
                  {member.userId === meId && <span className="text-white/40"> (you)</span>}
                </p>
                <p className="text-[12px] text-white/45">
                  {!member.connected
                    ? "Not connected"
                    : reachable
                      ? "Connected · gets alerts now"
                      : "Connected · alerts start after their next message"}
                </p>
              </div>
              {isAdmin && member.connected && member.userId !== meId && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(`Disconnect ${member.name}'s WhatsApp?`)) return;
                    start(async () => {
                      await unlinkWhatsapp(member.userId);
                      router.refresh();
                    });
                  }}
                  className="text-[12px] text-white/45 hover:text-[#F87171]"
                >
                  Disconnect
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
