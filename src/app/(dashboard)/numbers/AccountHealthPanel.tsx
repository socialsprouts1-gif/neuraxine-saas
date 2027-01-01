"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  Clock,
  ExternalLink,
  Loader2,
  OctagonAlert,
  RefreshCw,
} from "lucide-react";
import {
  accountChecklist,
  summarise,
  type HealthFacts,
  type HealthItem,
  type HealthState,
} from "@/lib/account-health";
import { checkAccountHealth } from "./number-actions";

const STATE: Record<HealthState, { icon: typeof CheckCircle2; className: string; label: string }> =
  {
    done: { icon: CheckCircle2, className: "text-accent-ink", label: "Done" },
    todo: { icon: CircleAlert, className: "text-[#FACC15]", label: "To do" },
    waiting: { icon: Clock, className: "text-white/55", label: "Waiting for Meta" },
    blocked: { icon: OctagonAlert, className: "text-[#F87171]", label: "Needs fixing" },
    unknown: { icon: CircleHelp, className: "text-white/35", label: "Couldn't check" },
  };

const TONE: Record<string, string> = {
  green: "border-accent/25 bg-accent/[0.05]",
  amber: "border-[#FACC15]/25 bg-[#FACC15]/[0.04]",
  red: "border-[#F87171]/30 bg-[#F87171]/[0.05]",
  grey: "border-white/10 bg-white/[0.03]",
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Everything Meta checks before this number's messages go out, as a list
 * the business can work through itself: what is done, what to do, and
 * what is only waiting on Meta.
 */
export default function AccountHealthPanel({
  id,
  facts: stored,
}: {
  id: string;
  facts: HealthFacts | null;
}) {
  const router = useRouter();
  const [facts, setFacts] = useState(stored);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const items = facts ? accountChecklist(facts) : [];
  const summary = facts ? summarise(items) : null;
  const [open, setOpen] = useState(summary ? summary.toFix.length > 0 : false);

  const check = () => {
    setError(null);
    startTransition(async () => {
      const result = await checkAccountHealth(id);
      if (!result.ok || !result.facts) {
        setError(result.error ?? "The check could not run. Try again in a minute.");
        return;
      }
      setFacts(result.facts);
      const next = summarise(accountChecklist(result.facts));
      setOpen(next.toFix.length > 0 || next.waiting > 0);
      router.refresh();
    });
  };

  const button = (
    <button
      type="button"
      onClick={check}
      disabled={pending}
      className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent-ink hover:underline disabled:opacity-50"
    >
      {pending ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
      ) : (
        <RefreshCw className="w-3.5 h-3.5" />
      )}
      {pending ? "Checking…" : "Check now"}
    </button>
  );

  if (!facts || !summary) {
    return (
      <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[13.5px] font-semibold">Account health checklist</div>
            <p className="text-[12.5px] text-white/45 mt-0.5">
              Verification, daily limit, payment method, quality and more, checked with Meta.
            </p>
          </div>
          {button}
        </div>
        {error && <p className="text-xs text-[#F87171] mt-2">{error}</p>}
      </div>
    );
  }

  return (
    <div className={`mt-4 rounded-xl border px-4 py-3 ${TONE[summary.tone]}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="text-left min-w-0 flex-1"
          aria-expanded={open}
        >
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            Account health checklist
            <span className="text-[11.5px] font-medium text-white/45 tabular-nums">
              {summary.done} of {summary.total} done
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-white/40 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </div>
          <p className="text-[12.5px] text-white/70 mt-0.5">{summary.headline}</p>
        </button>
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-[11.5px] text-white/35">Checked {when(facts.checkedAt)}</span>
          {button}
        </div>
      </div>

      {error && <p className="text-xs text-[#F87171] mt-2">{error}</p>}

      {open && (
        <ul className="mt-3 space-y-2.5 border-t border-white/8 pt-3">
          {[...items]
            .sort((a, b) => order(a) - order(b))
            .map((item) => (
              <Row key={item.key} item={item} />
            ))}
        </ul>
      )}
    </div>
  );
}

const ORDER: Record<HealthState, number> = { blocked: 0, todo: 1, waiting: 2, unknown: 3, done: 4 };
const order = (item: HealthItem) => ORDER[item.state];

function Row({ item }: { item: HealthItem }) {
  const style = STATE[item.state];
  const Icon = style.icon;
  const external = item.link?.href.startsWith("http");
  return (
    <li className="flex gap-2.5">
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${style.className}`} aria-label={style.label} />
      <div className="min-w-0">
        <div className="text-[13px] font-medium">
          {item.label}
          {item.state !== "done" && (
            <span className={`ml-2 text-[11px] font-semibold ${style.className}`}>
              {style.label}
            </span>
          )}
        </div>
        <p className="text-[12.5px] text-white/55 leading-relaxed">{item.says}</p>
        {item.fix && (
          <p className="text-[12.5px] text-white/80 leading-relaxed mt-0.5">{item.fix}</p>
        )}
        {item.link &&
          (external ? (
            <a
              href={item.link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent-ink hover:underline mt-1"
            >
              {item.link.label}
              <ExternalLink className="w-3 h-3" />
            </a>
          ) : (
            <Link
              href={item.link.href}
              className="inline-block text-[12.5px] font-semibold text-accent-ink hover:underline mt-1"
            >
              {item.link.label}
            </Link>
          ))}
      </div>
    </li>
  );
}
