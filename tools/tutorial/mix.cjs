/* Put a voiceover onto the film.
 *
 *   node mix.cjs <lang> <voice-file> [outDir]
 *
 * Takes one continuous read of the whole script — which is what a
 * text-to-speech tool gives you when you paste the lot in — finds the
 * nine lines inside it, and lays each one on its own scene.
 *
 * Why not just play the read from the top: it is shorter than the film
 * (the voice does not pause for the animation), so by the third scene
 * the words are describing a picture that went by twenty seconds ago.
 * Each line has to start when its scene does.
 *
 * Finding the splits: the pauses between paragraphs are not reliably
 * longer than the pauses between sentences, so the longest-gap trick
 * does not work. What does work is predicting how long each line should
 * take — words take time and so do full stops, two numbers fitted from
 * the read itself — and snapping each prediction to the nearest real
 * pause. The fit is printed, so a bad split is visible rather than
 * silently shipped.
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { SCENES } = require("./script.js");

/** The voice starts just after its scene does, never before. */
const LEAD = 0.35;
/** Padding into the surrounding silence, so no syllable is clipped. */
const AIR = 0.12;
/** How far from its predicted time a split may be snapped. */
const REACH = 5.0;

const lang = process.argv[2];
const voice = process.argv[3];
const outDir = process.argv[4] || path.join("/tmp/tutorial-mix", lang || "x");

if (!lang || !voice) {
  console.error("usage: node mix.cjs <en|hi> <voice-file> [outDir]");
  process.exit(1);
}

const ff = (args) => execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", ...args], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
});

function duration(file) {
  return Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {
      encoding: "utf8",
    }).trim()
  );
}

/** Every pause in the read, as {at, length}. */
function pauses(file) {
  let log = "";
  try {
    ff(["-i", file, "-af", "silencedetect=noise=-40dB:d=0.22", "-f", "null", "-"]);
  } catch (error) {
    log = String(error.stderr ?? "");
  }
  // ffmpeg writes the detector's findings to stderr even on success.
  if (!log) {
    try {
      log = execFileSync(
        "sh",
        ["-c", `ffmpeg -nostdin -hide_banner -nostats -i ${JSON.stringify(file)} -af silencedetect=noise=-40dB:d=0.22 -f null - 2>&1`],
        { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
      );
    } catch (error) {
      log = String(error.stdout ?? "");
    }
  }

  const found = [];
  let start = null;
  for (const m of log.matchAll(/silence_(start|end): ([\d.]+)/g)) {
    if (m[1] === "start") start = Number(m[2]);
    else if (start !== null) {
      found.push({ at: (start + Number(m[2])) / 2, length: Number(m[2]) - start });
      start = null;
    }
  }
  return found;
}

/** Fit duration ≈ a·words + c·sentences, and say how badly it fits. */
function fit(lengths, words, stops) {
  const n = lengths.length;
  let ww = 0, ws = 0, ss = 0, wd = 0, sd = 0;
  for (let i = 0; i < n; i += 1) {
    ww += words[i] * words[i];
    ws += words[i] * stops[i];
    ss += stops[i] * stops[i];
    wd += words[i] * lengths[i];
    sd += stops[i] * lengths[i];
  }
  const det = ww * ss - ws * ws;
  const a = (wd * ss - sd * ws) / det;
  const c = (ww * sd - ws * wd) / det;
  let error = 0;
  for (let i = 0; i < n; i += 1) error += (lengths[i] - a * words[i] - c * stops[i]) ** 2;
  return { a, c, error };
}

const words = SCENES.map((s) => s[lang].vo.trim().split(/\s+/).length);
const stops = SCENES.map((s) => (s[lang].vo.match(/[.!?](\s|$)/g) ?? []).length);
const total = duration(voice);
const gaps = pauses(voice);
if (gaps.length < SCENES.length - 1) {
  console.error(`only ${gaps.length} pauses found — is this one continuous read of the whole script?`);
  process.exit(1);
}

// Candidates: every pause near where even pacing would put each break.
const perWord = total / words.reduce((sum, n) => sum + n, 0);
const candidates = [];
let seen = 0;
for (let i = 0; i < SCENES.length - 1; i += 1) {
  seen += words[i];
  const want = seen * perWord;
  const near = gaps.filter((g) => Math.abs(g.at - want) <= REACH);
  if (near.length === 0) {
    console.error(`line ${i + 1}: no pause within ${REACH}s of ${want.toFixed(1)}s`);
    process.exit(1);
  }
  candidates.push(near);
}

// The combination that the fit likes best, nudged towards longer pauses
// so a tie goes to the one that sounds like a paragraph break.
let best = null;
const walk = (depth, chosen) => {
  if (depth === candidates.length) {
    const bounds = [0, ...chosen.map((g) => g.at), total];
    const lengths = bounds.slice(1).map((b, i) => b - bounds[i]);
    const { a, c, error } = fit(lengths, words, stops);
    const score = error - 1.2 * chosen.reduce((sum, g) => sum + g.length, 0);
    if (!best || score < best.score) best = { score, cuts: chosen.map((g) => g.at), a, c, lengths };
    return;
  }
  for (const g of candidates[depth]) {
    if (depth > 0 && g.at <= chosen[depth - 1].at) continue;
    walk(depth + 1, [...chosen, g]);
  }
};
walk(0, []);

console.log(`fit: ${best.a.toFixed(3)}s per word + ${best.c.toFixed(3)}s per full stop\n`);
console.log("line            plays        length   predicted   off by   room");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const bounds = [0, ...best.cuts, total];
const clips = [];
let worst = 0;

SCENES.forEach((scene, i) => {
  const from = Math.max(0, bounds[i] - AIR);
  const to = Math.min(total, bounds[i + 1] + AIR);
  const file = path.join(outDir, `${String(i + 1).padStart(2, "0")}-${scene.id}.wav`);
  ff(["-y", "-v", "error", "-i", voice, "-ss", from.toFixed(3), "-to", to.toFixed(3),
      "-ac", "1", "-ar", "48000", file]);

  const at = scene.start + LEAD;
  const ends = at + (to - from);
  const room = scene.end - ends;
  const predicted = best.a * words[i] + best.c * stops[i];
  const off = best.lengths[i] - predicted;
  worst = Math.max(worst, Math.abs(off));

  console.log(
    `${String(i + 1).padStart(2, "0")}-${scene.id.padEnd(11)} ${at.toFixed(1).padStart(6)}s ` +
      `${(to - from).toFixed(1).padStart(8)}s ${predicted.toFixed(1).padStart(10)}s ` +
      `${(off >= 0 ? "+" : "") + off.toFixed(1)}s`.padStart(9) +
      `${(room >= 0 ? "+" : "") + room.toFixed(1)}s`.padStart(8)
  );

  if (room < -0.05) {
    console.error(`\n${scene.id} runs ${(-room).toFixed(1)}s past its scene — slow that line or re-record it.`);
    process.exit(1);
  }
  clips.push({ file, at });
});

if (worst > 3) {
  console.error(`\nworst line is ${worst.toFixed(1)}s from where it should be — check the splits before shipping.`);
  process.exit(1);
}

// One loudness pass over the whole track, so no line is louder than its
// neighbour, and -16 LUFS because that is what the web expects.
const inputs = clips.flatMap((c) => ["-i", c.file]);
const delays = clips.map((c, i) => `[${i}]adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`).join(";");
const merge =
  clips.map((_, i) => `[a${i}]`).join("") +
  `amix=inputs=${clips.length}:normalize=0:dropout_transition=0[m]`;
const mix = path.join(outDir, "mix.wav");
ff(["-y", "-v", "error", ...inputs, "-filter_complex",
    `${delays};${merge};[m]loudnorm=I=-16:TP=-1.5:LRA=11,apad[out]`,
    "-map", "[out]", "-t", String(SCENES[SCENES.length - 1].end),
    "-ac", "2", "-ar", "48000", mix]);

const silent = path.resolve(__dirname, `../../public/guides/neura-chat-tour-${lang}.mp4`);
const out = path.join(outDir, `neura-chat-tour-${lang}.mp4`);
ff(["-y", "-v", "error", "-i", silent, "-i", mix,
    "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart", "-shortest", out]);

console.log(`\n${out} — ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${duration(out).toFixed(1)}s`);
console.log(`copy it over public/guides/neura-chat-tour-${lang}.mp4 when it sounds right.`);
