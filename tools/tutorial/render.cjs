/* Turn the stage into an MP4.
 *
 *   node render.cjs <lang> <workDir> [--frames N] [--jobs N]
 *
 * Frames are screenshotted one at a time from a page that is loaded once
 * and told which frame to be. That is slower than recording the screen
 * and exactly reproducible, which matters more: a tutorial gets re-cut
 * every time the product changes, and the second cut should differ only
 * where the product does.
 */

const { chromium } = require("/opt/node22/lib/node_modules/playwright");
const { execFileSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const { FPS, TOTAL_FRAMES } = require("./script.js");

const lang = process.argv[2] || "en";
const work = process.argv[3] || path.join("/tmp/tutorial", lang);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : Number(process.argv[i + 1]);
};
const frames = arg("--frames", TOTAL_FRAMES);
const jobs = Math.max(1, arg("--jobs", 3));

const framesDir = path.join(work, "frames");
const stage = "file://" + path.resolve(__dirname, "stage.html");

/** One browser page rendering every `jobs`-th frame. */
async function worker(browser, offset, report) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  await page.goto(stage);
  await page.evaluate(() => window.__ready);

  for (let f = offset; f < frames; f += jobs) {
    await page.evaluate(([n, l]) => window.__setFrame(n, l), [f, lang]);
    await page.screenshot({
      path: path.join(framesDir, String(f).padStart(5, "0") + ".jpg"),
      type: "jpeg",
      quality: 95,
    });
    report();
  }

  await page.close();
  return problems;
}

(async () => {
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const started = Date.now();
  let done = 0;
  const report = () => {
    done += 1;
    if (done % 300 === 0 || done === frames) {
      const per = (Date.now() - started) / done;
      const left = Math.round(((frames - done) * per) / 1000);
      console.log(`${lang}: ${done}/${frames} frames · ~${left}s left`);
    }
  };

  const browser = await chromium.launch();
  const results = await Promise.all(
    Array.from({ length: jobs }, (_, i) => worker(browser, i, report))
  );
  await browser.close();

  const problems = results.flat();
  if (problems.length) {
    console.error("page errors:", problems.slice(0, 5).join(" | "));
    process.exit(1);
  }

  const out = path.join(work, `neura-chat-tour-${lang}.mp4`);
  // A silent stereo track rather than no track at all: a video with no
  // audio stream makes some players and uploaders behave oddly, and it
  // is the thing a voiceover gets mixed into later.
  execFileSync("ffmpeg", [
    "-y",
    "-framerate", String(FPS),
    "-i", path.join(framesDir, "%05d.jpg"),
    "-f", "lavfi",
    "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
    "-shortest",
    "-c:v", "libx264",
    "-preset", "slow",
    "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "96k",
    "-movflags", "+faststart",
    out,
  ], { stdio: "inherit" });

  // The still the player shows before anybody presses play: the title
  // card, fully arrived.
  execFileSync("ffmpeg", [
    "-y",
    "-i", path.join(framesDir, String(Math.round(4.5 * FPS)).padStart(5, "0") + ".jpg"),
    "-vf", "scale=1280:-2",
    "-frames:v", "1",
    "-update", "1",
    "-q:v", "4",
    path.join(work, `neura-chat-tour-${lang}.jpg`),
  ], { stdio: "inherit" });

  const size = (fs.statSync(out).size / 1e6).toFixed(1);
  console.log(`\n${out} — ${size} MB, ${(frames / FPS).toFixed(1)}s`);
  fs.rmSync(framesDir, { recursive: true, force: true });
})();
