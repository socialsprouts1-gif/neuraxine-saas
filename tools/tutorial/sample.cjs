/* Grab a few frames so the thing can be looked at before 5,400 of them
 * are rendered. Usage: node sample.cjs <outDir> [lang] [seconds...] */

const { chromium } = require("/opt/node22/lib/node_modules/playwright");
const path = require("path");
const fs = require("fs");
const { FPS, SCENES } = require("./script.js");

const outDir = process.argv[2] || "/tmp/sample";
const lang = process.argv[3] || "en";
const given = process.argv.slice(4).map(Number).filter((n) => !Number.isNaN(n));

// One frame from a point in each scene where it has finished arriving.
const times = given.length
  ? given
  : SCENES.map((s) => Math.min(s.end - 1.2, s.start + (s.end - s.start) * 0.72));

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto("file://" + path.resolve(__dirname, "stage.html"));
  await page.evaluate(() => window.__ready);

  for (const seconds of times) {
    const frame = Math.round(seconds * FPS);
    await page.evaluate(([f, l]) => window.__setFrame(f, l), [frame, lang]);
    const name = `${String(Math.round(seconds)).padStart(3, "0")}s.jpg`;
    await page.screenshot({ path: path.join(outDir, name), type: "jpeg", quality: 92 });
    process.stdout.write(`${name} `);
  }

  console.log("\nerrors:", errors.length ? errors.join(" | ") : "none");
  await browser.close();
})();
