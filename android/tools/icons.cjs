/* Draw every icon and splash image the Android app needs, from the one
 * logo the website already uses (src/app/icon.svg).
 *
 *   node android/tools/icons.cjs
 *
 * Rendered by Chromium rather than resized from a PNG, so each density
 * is drawn sharp at its own size instead of a 512px image squeezed down
 * to 48. The logo's real outline is measured first, because the SVG has
 * padding of its own and every one of these sizes is a fraction of the
 * logo, not of its canvas.
 *
 * Measured from drawn pixels, not getBBox(). The mark is made of thick
 * strokes, and getBBox measures the centre-line of a stroke rather than
 * the ink — the first run trusted it and drew the logo 60% too big, so
 * every launcher cropped it.
 */

const path = require("path");
const fs = require("fs");
const { chromium } = require(process.env.PLAYWRIGHT || "/opt/node22/lib/node_modules/playwright");

const ROOT = path.resolve(__dirname, "../..");
const RES = path.join(ROOT, "android/app/src/main/res");
const SVG = fs.readFileSync(path.join(ROOT, "src/app/icon.svg"), "utf8");
const BACKDROP = "#0A0A0F"; // the icon's own square, and the splash behind it

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

/**
 * One image: `canvas` px square, the logo's outline scaled to `fill` of
 * it and centred. `shape` paints a backdrop; `mono` turns the logo into
 * a flat white silhouette (notification and themed icons must be one
 * colour — Android tints them itself).
 */
function page({ canvas, fill, shape, mono }) {
  return `<!doctype html><html><body style="margin:0;background:transparent">
  <div id="box" style="width:${canvas}px;height:${canvas}px;position:relative;overflow:hidden;
    ${shape === "square" ? `background:${BACKDROP};border-radius:${canvas * 0.22}px;` : ""}
    ${shape === "circle" ? `background:${BACKDROP};border-radius:50%;` : ""}">
    <div id="logo" style="position:absolute;left:0;top:0;width:${canvas}px;height:${canvas}px;
      ${mono ? "filter:brightness(0) invert(1);" : ""}">${SVG}</div>
  </div>
  <script>
    (async () => {
      const svg = document.querySelector('#logo svg');
      svg.setAttribute('width', '${canvas}'); svg.setAttribute('height', '${canvas}');
      const vb = svg.viewBox.baseVal;

      // Draw the untouched logo big, and find where the ink actually is.
      const probe = 1200;
      const raw = new XMLSerializer().serializeToString(svg)
        .replace(/ width="[^"]*"/, ' width="' + probe + '"')
        .replace(/ height="[^"]*"/, ' height="' + probe + '"');
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw);
      await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = probe;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, probe, probe);
      const d = g.getImageData(0, 0, probe, probe).data;
      let x0 = probe, y0 = probe, x1 = -1, y1 = -1;
      for (let y = 0; y < probe; y++) for (let x = 0; x < probe; x++) {
        if (d[(y * probe + x) * 4 + 3] > 24) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      // Pixels back to viewBox units.
      const u = vb.width / probe;
      const b = { x: vb.x + x0 * u, y: vb.y + y0 * u, width: (x1 - x0) * u, height: (y1 - y0) * u };

      const side = Math.max(b.width, b.height);
      const scale = (${canvas} * ${fill}) / side;           // px per viewBox unit
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      svg.setAttribute('viewBox', [cx - ${canvas} / 2 / scale, cy - ${canvas} / 2 / scale,
                                   ${canvas} / scale, ${canvas} / scale].join(' '));
      window.ready = true;
    })();
  </script></body></html>`;
}

const JOBS = [];
for (const [density, x] of Object.entries(DENSITIES)) {
  // API 21–25: the whole icon in one picture.
  JOBS.push({ out: `mipmap-${density}/ic_launcher.png`, canvas: 48 * x, fill: 0.62, shape: "square" });
  JOBS.push({ out: `mipmap-${density}/ic_launcher_round.png`, canvas: 48 * x, fill: 0.58, shape: "circle" });
  // API 26+: adaptive. 108dp canvas, of which a 66dp circle is the most
  // any launcher promises to show — so the logo stays well inside it.
  JOBS.push({ out: `mipmap-${density}/ic_launcher_foreground.png`, canvas: 108 * x, fill: 0.5 });
  // API 33+: themed icons, the phone recolours this one to its palette.
  JOBS.push({ out: `mipmap-${density}/ic_launcher_monochrome.png`, canvas: 108 * x, fill: 0.5, mono: true });
  // Shown by Chrome while the first page loads.
  JOBS.push({ out: `drawable-${density}/splash.png`, canvas: 160 * x, fill: 0.82 });
  // Status-bar icon for notifications: white, nothing else, by Android's rules.
  JOBS.push({ out: `drawable-${density}/ic_notification_icon.png`, canvas: 24 * x, fill: 0.86, mono: true });
}

async function main() {
  const browser = await chromium.launch();
  const tab = await browser.newPage();
  for (const job of JOBS) {
    await tab.setViewportSize({ width: job.canvas, height: job.canvas });
    await tab.setContent(page(job));
    await tab.waitForFunction(() => window.ready === true);
    const file = path.join(RES, job.out);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await tab.locator("#box").screenshot({ path: file, omitBackground: true });

    if (!job.shape) {
      const ink = await tab.evaluate(async (src) => {
        const im = new Image(); im.src = src; await im.decode();
        const c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
        const g = c.getContext("2d"); g.drawImage(im, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let x0 = c.width, x1 = -1, y0 = c.height, y1 = -1;
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++)
          if (d[(y * c.width + x) * 4 + 3] > 24) {
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        return Math.max(x1 - x0 + 1, y1 - y0 + 1) / c.width;
      }, "data:image/png;base64," + fs.readFileSync(file).toString("base64"));
      if (Math.abs(ink - job.fill) > 0.06) {
        throw new Error(`${job.out}: logo fills ${ink.toFixed(2)} of the image, wanted ${job.fill}`);
      }
    }
  }
  await browser.close();
  console.log(`drew ${JOBS.length} images into ${path.relative(ROOT, RES)}`);
}

// The store graphics reuse the same logo drawing.
module.exports = { page, BACKDROP, SVG };
if (require.main === module) main();
