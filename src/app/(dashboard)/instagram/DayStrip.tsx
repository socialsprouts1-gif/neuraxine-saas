import { dayLabel, peak, type Day } from "@/lib/instagram-results";

// Fourteen days of comments, as bars.
//
// Its own component so the Results page reads as four blocks rather than
// as one block and sixty lines of bar arithmetic — and so the bars can
// be looked at on their own without a database behind them.
//
// Two numbers per bar, drawn as one bar with a filled part rather than
// as two bars side by side: "how much came in" and "how much of it got
// an answer" is a part of a whole, and two bars invite the reader to
// compare them as if they were separate quantities.

export default function DayStrip({ days }: { days: Day[] }) {
  const tallest = peak(days);

  if (tallest === 0) {
    return (
      <p className="text-sm text-white/45 leading-relaxed">
        Nothing came in over the last {days.length} days.
      </p>
    );
  }

  return (
    <div className="flex items-end gap-1.5 sm:gap-2 h-36">
      {days.map((day) => {
        // A day with one comment on a chart whose tallest day is ninety
        // would round to nothing. A floor of 4% keeps it visible as a
        // day something happened, which is the thing being read.
        const height = day.seen > 0 ? Math.max((day.seen / tallest) * 100, 4) : 0;
        const answered = day.seen > 0 ? (day.answered / day.seen) * 100 : 0;

        return (
          <div
            key={day.date}
            className="flex-1 min-w-0 flex flex-col items-center justify-end h-full gap-2 group"
            title={`${dayLabel(day.date)} · ${day.seen} in, ${day.answered} answered`}
          >
            <div className="w-full flex-1 flex items-end">
              <div
                className="w-full rounded-[5px] bg-white/10 relative overflow-hidden transition-colors group-hover:bg-white/[0.16]"
                style={{ height: `${height}%` }}
              >
                <div
                  className="absolute inset-x-0 bottom-0 bg-accent"
                  style={{ height: `${answered}%` }}
                />
              </div>
            </div>
            <span className="text-[10.5px] text-white/30 tabular-nums whitespace-nowrap">
              {dayLabel(day.date).split(" ")[0]}
            </span>
          </div>
        );
      })}
    </div>
  );
}
