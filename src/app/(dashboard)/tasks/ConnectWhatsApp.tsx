"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, Loader2, Smartphone } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { linkMessage, withinWindow } from "@/lib/team-assistant";
import { startWhatsappLink, unlinkWhatsapp, whatsappLinkStatus } from "./actions";

interface BusinessNumber {
  digits: string;
  display: string;
  label: string;
}

const POLL_MS = 4000;

/**
 * Connecting the member's own WhatsApp. They send a code from their phone
 * to the business number; that message is the proof the number is theirs.
 */
export default function ConnectWhatsApp({
  linked,
  numbers,
  now,
}: {
  linked: { number: string; lastInboundAt: string | null } | null;
  numbers: BusinessNumber[];
  now: number;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(0);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, startStarting] = useTransition();
  const [leaving, startLeaving] = useTransition();

  // While a code is out, ask every few seconds whether it has arrived, so
  // the page turns green on its own once the message is sent.
  useEffect(() => {
    if (!code || linked) return;
    const timer = setInterval(async () => {
      const status = await whatsappLinkStatus();
      if (status.linked) {
        clearInterval(timer);
        router.refresh();
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [code, linked, router]);

  const business = numbers[choice] ?? numbers[0];

  if (numbers.length === 0) {
    return (
      <Card className="p-5">
        <h2 className="text-[15px] font-semibold">Your WhatsApp</h2>
        <p className="mt-2 text-[13px] text-white/55">
          Connect a WhatsApp business number first, on the WhatsApp Numbers page. Your team then
          messages that number from their own phones.
        </p>
      </Card>
    );
  }

  if (linked) {
    const fresh = withinWindow(linked.lastInboundAt, now);
    return (
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h2 className="text-[15px] font-semibold">Your WhatsApp is connected</h2>
            <p className="mt-1 text-[13px] text-white/60">
              +{linked.number} · message {business.display} any time and type <b>help</b>.
            </p>
            {!fresh && (
              <p className="mt-2 text-[12.5px] text-[#FACC15]">
                To get task alerts and reminders, send any message to the assistant once a day.
                WhatsApp only lets a business message people who wrote to it in the last 24 hours.
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <a
                href={`https://wa.me/${business.digits}?text=${encodeURIComponent("report")}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary text-sm"
              >
                Open WhatsApp <ExternalLink className="w-4 h-4" />
              </a>
              <button
                type="button"
                disabled={leaving}
                onClick={() =>
                  startLeaving(async () => {
                    const result = await unlinkWhatsapp();
                    if (!result.ok) setError(result.error ?? "Couldn't disconnect.");
                    router.refresh();
                  })
                }
                className="btn-secondary text-sm"
              >
                {leaving ? "Disconnecting…" : "Disconnect"}
              </button>
              {error && <span className="text-[12.5px] text-[#F87171]">{error}</span>}
            </div>
          </div>
        </div>
      </Card>
    );
  }

  const start = () => {
    setError(null);
    startStarting(async () => {
      const result = await startWhatsappLink();
      if (result.ok && result.code) setCode(result.code);
      else setError(result.error ?? "Couldn't start. Please try again.");
    });
  };

  const message = code ? linkMessage(code) : "";
  const href = code ? `https://wa.me/${business.digits}?text=${encodeURIComponent(message)}` : "";
  // The code works on any of the workspace's numbers, which helps the
  // owner whose only WhatsApp is the business number itself.
  const others = numbers.filter((number) => number.digits !== business.digits);

  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <Smartphone className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] font-semibold">Connect your WhatsApp</h2>
          <p className="mt-1 text-[13px] text-white/60">
            Ask for reports, give tasks and get reminders by messaging your business number from
            your own phone. Each person on the team connects their own number.
          </p>

          {numbers.length > 1 && !code && (
            <label className="mt-4 block text-[12.5px] text-white/55">
              Business number to message
              <select
                value={choice}
                onChange={(event) => setChoice(Number(event.target.value))}
                className="mt-1 block w-full max-w-xs bg-white/5 border border-white/12 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-accent/50"
              >
                {numbers.map((number, index) => (
                  <option key={number.digits} value={index} className="bg-[#0b1511]">
                    {number.display}
                    {number.label ? ` · ${number.label}` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

          {!code ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={start}
                disabled={starting}
                className="btn-primary text-sm"
              >
                {starting && <Loader2 className="w-4 h-4 animate-spin" />}
                Connect my WhatsApp
              </button>
              {error && <span className="text-[12.5px] text-[#F87171]">{error}</span>}
            </div>
          ) : (
            <ol className="mt-4 space-y-3 text-[13px] text-white/70">
              <li>
                <span className="font-semibold text-white">1.</span> On your phone, tap the button
                below. WhatsApp opens with the message ready. Send it from your{" "}
                <b>personal WhatsApp</b>, not from {business.display} itself: a message to yourself
                never reaches us.
                <div className="mt-2">
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary text-sm"
                  >
                    Open WhatsApp <ExternalLink className="w-4 h-4" />
                  </a>
                </div>
              </li>
              <li>
                <span className="font-semibold text-white">2.</span> Press send. Or type this
                message yourself to <b>{business.display}</b>:
                <code className="mt-2 block w-fit rounded-lg bg-white/[0.06] border border-white/10 px-3 py-1.5 text-[14px] tracking-wide text-accent-ink">
                  {message}
                </code>
              </li>
              {others.length > 0 && (
                <li className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[12.5px] text-white/60">
                  Is {business.display} the WhatsApp on your phone? Send the same message to your
                  other business number instead:{" "}
                  {others.map((number, index) => (
                    <span key={number.digits}>
                      {index > 0 && ", "}
                      <a
                        href={`https://wa.me/${number.digits}?text=${encodeURIComponent(message)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-accent-ink hover:underline"
                      >
                        {number.display}
                      </a>
                    </span>
                  ))}
                  .
                </li>
              )}
              <li className="flex items-center gap-2 text-white/50">
                <Loader2 className="w-4 h-4 animate-spin" /> Waiting for your message. The code
                works for 30 minutes.
              </li>
            </ol>
          )}
        </div>
      </div>
    </Card>
  );
}
