#!/usr/bin/env node
/**
 * Makes a school's store screenshots and graphics from screen captures of the demo build.
 *   node scripts/store_frames.mjs <school id>
 *
 * Reads schools/<id>/store/screenshots.json (colors, captions, which capture goes in each shot) and the captures in
 * schools/<id>/store/captures/{iphone,ipad,android}/<name>.jpg (the school's store/README.md says how to
 * take them). Without Android captures, the iPhone ones are used with the iPhone's status bar cut off. Writes:
 *   screenshots/iphone/NN.jpg   1320 × 2868  App Store, iPhone 6.9" (Apple scales it down for smaller iPhones)
 *   screenshots/ipad/NN.jpg     2064 × 2752  App Store, iPad 13" (also fine as Google Play's tablet screenshots)
 *   screenshots/android/NN.jpg  1080 × 1920  Google Play phone screenshots
 *   graphics/feature-graphic.png 1024 × 500  Google Play
 *   graphics/play-icon.png        512 × 512  Google Play (from the school's app icon)
 * Uses Playwright's Chromium; on a Mac without it, add `--chrome` to use the installed Google Chrome.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [school, flag] = process.argv.slice(2);
if (!school) { console.error('Usage: node scripts/store_frames.mjs <school id> [--chrome]'); process.exit(1); }
const ROOT = join(import.meta.dirname, '..');
const STORE = join(ROOT, 'schools', school, 'store');
const cfg = JSON.parse(readFileSync(join(STORE, 'screenshots.json'), 'utf8'));
const dataUrl = (file) => `data:image/${file.endsWith('.png') ? 'png' : 'jpeg'};base64,${readFileSync(file).toString('base64')}`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Each size: the canvas, the caption's sizes and room, and the screenshot's width. Captures from any iPhone with the
 * same shape (iPhone 17 Pro or Pro Max) and any 13-inch iPad work: they're scaled to fit. When an iPhone capture
 * stands in for Android, its status bar (IPHONE_STATUS_BAR pixels at 3x) is cut off.
 */
const SIZES = {
  iphone: { w: 1320, h: 2868, top: 150, title: 104, sub: 56, gap: 70, shot: 1060, radius: 70, from: 'iphone' },
  ipad: { w: 2064, h: 2752, top: 150, title: 110, sub: 60, gap: 80, shot: 1640, radius: 50, from: 'ipad' },
  android: { w: 1080, h: 1920, top: 96, title: 70, sub: 38, gap: 48, shot: 840, radius: 40, from: 'android' },
};
const IPHONE_STATUS_BAR = 186;

function page(size, shot, capture) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { margin: 0; box-sizing: border-box; }
    body { width: ${size.w}px; height: ${size.h}px; overflow: hidden; font-family: -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif;
      background: linear-gradient(170deg, ${cfg.background} 0%, ${cfg.background2 ?? cfg.background} 100%); color: ${cfg.text}; text-align: center; }
    .cap { padding: ${size.top}px ${Math.round(size.w * 0.08)}px 0; }
    h1 { font-size: ${size.title}px; line-height: 1.08; font-weight: 800; letter-spacing: -0.01em; }
    p { margin-top: ${Math.round(size.sub * 0.45)}px; font-size: ${size.sub}px; line-height: 1.25; color: ${cfg.accent}; font-weight: 600; }
    .frame { position: absolute; left: 50%; transform: translateX(-50%); width: ${size.shot}px; border-radius: ${size.radius}px ${size.radius}px 0 0;
      overflow: hidden; border: ${Math.round(size.w / 180)}px solid ${cfg.accent}; border-bottom: none; box-shadow: 0 30px 80px rgba(0,0,0,0.45); }
    .frame img { display: block; width: 100%; }
  </style></head><body>
    <div class="cap"><h1>${esc(shot.title)}</h1>${shot.subtitle ? `<p>${esc(shot.subtitle)}</p>` : ''}</div>
    <div class="frame" id="f"><img src="${capture.src}"></div>
    <script>{
      const cap = document.querySelector('.cap');
      const f = document.getElementById('f');
      f.style.top = (cap.offsetTop + cap.offsetHeight + ${size.gap}) + 'px';
      const img = f.querySelector('img');
      const done = () => {
        // The cut is in the capture's own pixels; the image is drawn at the frame's width.
        img.style.marginTop = '-' + (${capture.cut} * img.clientWidth / img.naturalWidth) + 'px';
        f.style.height = (${size.h} - f.offsetTop + 2) + 'px';
        document.body.dataset.ready = '1';
      };
      if (img.complete) done(); else img.onload = done;
    }</script></body></html>`;
}

const browser = await chromium.launch(flag === '--chrome' ? { channel: 'chrome' } : {});
let made = 0;
for (const [kind, size] of Object.entries(SIZES)) {
  const out = join(STORE, 'screenshots', kind);
  mkdirSync(out, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  for (const [i, shot] of cfg.shots.entries()) {
    let file = join(STORE, 'captures', size.from, `${shot.capture}.jpg`);
    let cut = 0;
    if (kind === 'android' && !existsSync(file)) { file = join(STORE, 'captures', 'iphone', `${shot.capture}.jpg`); cut = IPHONE_STATUS_BAR; }
    if (!existsSync(file)) { console.log(`skip ${kind} ${shot.capture}: no capture`); continue; }
    if (shot.only && !shot.only.includes(kind)) continue;
    await p.setContent(page(size, shot, { src: dataUrl(file), cut }));
    await p.waitForSelector('body[data-ready="1"]');
    await p.screenshot({ path: join(out, `${String(i + 1).padStart(2, '0')}-${shot.capture}.jpg`), type: 'jpeg', quality: 90 });
    made++;
  }
  await ctx.close();
}

// Google Play's feature graphic and icon.
const graphics = join(STORE, 'graphics');
mkdirSync(graphics, { recursive: true });
const icon = dataUrl(join(ROOT, 'schools', school, 'assets', 'icon.png'));
const g = cfg.featureGraphic;
const ctx = await browser.newContext({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  body { width: 1024px; height: 500px; overflow: hidden; display: flex; align-items: center; gap: 56px; padding: 0 80px;
    font-family: -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif; color: ${cfg.text};
    background: linear-gradient(120deg, ${cfg.background} 0%, ${cfg.background2 ?? cfg.background} 100%); }
  .badge { flex: none; width: 300px; height: 300px; border-radius: 50%; background: #fff; border: 12px solid ${cfg.accent};
    display: flex; align-items: center; justify-content: center; box-shadow: 0 18px 50px rgba(0,0,0,0.4); }
  .badge img { width: 262px; height: 262px; border-radius: 50%; }
  h1 { font-size: 76px; font-weight: 800; line-height: 1; }
  h2 { margin-top: 14px; font-size: 32px; font-weight: 600; color: ${cfg.accent}; }
  p { margin-top: 26px; font-size: 27px; line-height: 1.3; opacity: 0.92; }
</style></head><body>
  <div class="badge"><img src="${icon}"></div>
  <div><h1>${esc(g.title)}</h1><h2>${esc(g.subtitle)}</h2><p>${esc(g.line)}</p></div>
</body></html>`);
await p.waitForFunction(() => [...document.images].every((i) => i.complete));
await p.screenshot({ path: join(graphics, 'feature-graphic.png') });
await p.setViewportSize({ width: 512, height: 512 });
await p.setContent(`<!doctype html><body style="margin:0"><img src="${icon}" style="display:block;width:512px;height:512px"></body>`);
await p.waitForFunction(() => [...document.images].every((i) => i.complete));
await p.screenshot({ path: join(graphics, 'play-icon.png') });
await browser.close();
console.log(`Made ${made} screenshots and 2 graphics in schools/${school}/store/.`);
