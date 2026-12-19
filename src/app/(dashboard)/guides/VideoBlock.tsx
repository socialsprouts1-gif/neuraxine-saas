"use client";

import { useRef, useState } from "react";
import { Play } from "lucide-react";
import { timecode, type Block } from "@/lib/guides";

// The tour, with a way into the middle of it.
//
// A three-minute film is short enough to watch and long enough that
// somebody looking for the one part about broadcasts will not sit
// through the other two and a half minutes to find it. The chapter list
// is the whole point of putting it on a page rather than handing out a
// file: every part of it is one tap away.
//
// Two cuts, one per language, chosen with a switch. Switching keeps the
// place: somebody who gets ninety seconds in and decides they would
// rather have Hinglish does not start again.

type VideoData = Extract<Block, { kind: "video" }>;

export default function VideoBlock({ block }: { block: VideoData }) {
  const video = useRef<HTMLVideoElement>(null);
  /** Where the other cut was, while its file loads. */
  const resume = useRef<{ at: number; playing: boolean } | null>(null);
  const [track, setTrack] = useState(0);
  const [at, setAt] = useState(0);
  const [started, setStarted] = useState(false);

  const current = block.tracks[track] ?? block.tracks[0];

  const seek = (seconds: number) => {
    const node = video.current;
    if (!node) return;
    node.currentTime = seconds;
    setAt(seconds);
    setStarted(true);
    void node.play().catch(() => {
      // Autoplay with sound is refused on some phones. The frame has
      // still moved, which is what was asked for.
    });
  };

  const swap = (index: number) => {
    if (index === track) return;
    const node = video.current;
    // The element is replaced when the file changes, and a fresh one
    // will not take a position until it knows how long the file is. So
    // the position is parked here and put back on loadedmetadata.
    resume.current = {
      at: node?.currentTime ?? 0,
      playing: Boolean(node && !node.paused && !node.ended),
    };
    setTrack(index);
  };

  const restore = () => {
    const node = video.current;
    const want = resume.current;
    resume.current = null;
    if (!node || !want) return;
    node.currentTime = want.at;
    setAt(want.at);
    if (want.playing) void node.play().catch(() => {});
  };

  // Which chapter the playhead is inside, so the list says where you are.
  const activeChapter = block.chapters.reduce(
    (best, chapter, index) => (at + 0.25 >= chapter.at ? index : best),
    0
  );

  return (
    <figure className="m-0 not-prose">
      {block.tracks.length > 1 && (
        <div className="flex items-center gap-1 p-1 mb-3 rounded-xl bg-white/4 border border-white/8 w-fit">
          {block.tracks.map((option, index) => (
            <button
              key={option.label}
              type="button"
              onClick={() => swap(index)}
              className={`px-4 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
                index === track ? "bg-accent text-[#0D110D]" : "text-white/55 hover:text-white/85"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-black">
        <video
          ref={video}
          key={current.src}
          src={current.src}
          poster={current.poster}
          controls
          playsInline
          preload="metadata"
          className="block w-full aspect-video"
          onLoadedMetadata={restore}
          onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
          onPlay={() => setStarted(true)}
        />

        {/* A target big enough to hit on a phone, over the poster. The
            browser draws its own play button, and it is tiny. */}
        {!started && (
          <button
            type="button"
            aria-label="Play the tour"
            onClick={() => seek(0)}
            className="absolute inset-0 flex items-center justify-center group"
          >
            {/* No wash over the poster: the first frame is the title card,
                and dimming it to make a button readable makes the film
                look like it was shot in the dark. The button carries its
                own shadow instead. */}
            <span className="w-20 h-20 rounded-full bg-accent flex items-center justify-center shadow-[0_12px_40px_-8px_rgba(13,17,13,0.55)] group-hover:scale-105 transition-transform">
              <Play className="w-8 h-8 text-[#0D110D] ml-1" fill="currentColor" />
            </span>
          </button>
        )}
      </div>

      <ol className="mt-4 grid sm:grid-cols-2 gap-1.5">
        {block.chapters.map((chapter, index) => {
          const live = started && index === activeChapter;
          return (
            <li key={chapter.at}>
              <button
                type="button"
                onClick={() => seek(chapter.at)}
                className={`w-full flex items-baseline gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                  live ? "bg-accent/12" : "hover:bg-white/5"
                }`}
              >
                <span
                  className={`text-[12px] tabular-nums flex-shrink-0 ${
                    live ? "text-accent-ink" : "text-white/35"
                  }`}
                >
                  {timecode(chapter.at)}
                </span>
                <span
                  className={`text-[13.5px] leading-snug ${live ? "text-white" : "text-white/65"}`}
                >
                  {chapter.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <figcaption className="text-[12px] text-white/30 mt-3">
        {timecode(block.seconds)} · {current.label}
        {current.note && ` · ${current.note}`}
      </figcaption>
    </figure>
  );
}
