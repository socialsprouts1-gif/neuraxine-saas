/* The two images Google Play asks for on the store listing.
 *
 *   node android/tools/store-assets.cjs   →  android/store/
 *
 *   icon-512.png          512×512, the icon on the listing. Full-bleed
 *                         square: Play rounds the corners itself.
 *   feature-graphic.png   1024×500, the banner across the top of the
 *                         listing. No transparency — Play rejects it.
 */

const path = require("path");
const fs = require("fs");
const { chromium } = require(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright");
const { page, BACKDROP, SVG } = require("./icons.cjs");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "android/store");
const FONT = fs.readFileSync(path.join(ROOT, "tools/tutorial/fonts/space-grotesk.woff2")).toString("base64");

const banner = `<!doctype html><html><head><style>
  @font-face { font-family: "SG"; src: url(data:font/woff2;base64,${FONT}) format("woff2"); font-weight: 300 700; }
  * { margin: 0; box-sizing: border-box; }
  body { width: 1024px; height: 500px; overflow: hidden; font-family: "SG", sans-serif; }
  #box { position: relative; width: 1024px; height: 500px; background: ${BACKDROP}; overflow: hidden; }
  /* Two soft lights, the same green and blue the film uses. */
  .glow { position: absolute; border-radius: 50%; filter: blur(90px); }
  .g1 { width: 560px; height: 560px; left: -140px; top: -220px; background: rgba(80,195,77,0.30); }
  .g2 { width: 620px; height: 620px; right: -220px; bottom: -330px; background: rgba(78,127,181,0.26); }
  .row { position: absolute; inset: 0; display: flex; align-items: center; gap: 54px; padding: 0 84px; }
  .mark { width: 196px; height: 196px; flex-shrink: 0; }
  .mark svg { width: 196px; height: 196px; }
  h1 { color: #fff; font-size: 84px; font-weight: 700; letter-spacing: -0.035em; line-height: 1; }
  p { color: rgba(255,255,255,0.72); font-size: 31px; line-height: 1.3; margin-top: 20px; max-width: 560px; }
  .pill { display: inline-block; margin-top: 30px; padding: 11px 22px; border-radius: 999px;
          background: #50C34D; color: #0D110D; font-size: 21px; font-weight: 600; }
</style></head><body><div id="box">
  <div class="glow g1"></div><div class="glow g2"></div>
  <div class="row">
    <div class="mark">${SVG}</div>
    <div>
      <h1>Neura Chat</h1>
      <p>WhatsApp and Instagram, answered automatically.</p>
      <span class="pill">Chatbots · AI replies · One inbox</span>
    </div>
  </div>
</div><script>document.fonts.ready.then(() => { window.ready = true; });</script></body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const tab = await browser.newPage();

  await tab.setViewportSize({ width: 512, height: 512 });
  await tab.setContent(page({ canvas: 512, fill: 0.6 }));
  await tab.waitForFunction(() => window.ready === true);
  // Full-bleed: paint the backdrop behind the logo, square corners.
  await tab.evaluate((bg) => { document.getElementById("box").style.background = bg; }, BACKDROP);
  await tab.locator("#box").screenshot({ path: path.join(OUT, "icon-512.png"), omitBackground: false });

  await tab.setViewportSize({ width: 1024, height: 500 });
  await tab.setContent(banner);
  await tab.waitForFunction(() => window.ready === true);
  await tab.locator("#box").screenshot({ path: path.join(OUT, "feature-graphic.png"), omitBackground: false });

  await browser.close();
  console.log("wrote android/store/icon-512.png and feature-graphic.png");
})();
