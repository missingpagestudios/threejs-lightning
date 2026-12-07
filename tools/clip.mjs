// Usage: node tools/clip.mjs <version> <out.mp4> <seconds> [w] [h] [startSec=0] [extra query]
// Renders at 30 fps from the deterministic clock (2 sim steps per video frame).
import { chromium } from 'playwright-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [v, out, secs, w = '1280', h = '720', start = '0', extra = ''] = process.argv.slice(2);
const dir = mkdtempSync('/tmp/clip-');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://127.0.0.1:8123/index.html?v=${v}&capture=1&w=${w}&h=${h}${extra}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
if (+start > 0) await page.evaluate((n) => window.__step(n), Math.round(+start * 60));
const canvas = page.locator('canvas');
const SPF = Number(process.env.SPF ?? 2); // sim steps per video frame: 2 = real time, 1 = half speed
const N = Math.round(+secs * 30);
for (let i = 0; i < N; i++) {
  await page.evaluate((k) => window.__step(k), SPF);
  await canvas.screenshot({ path: `${dir}/f${String(i).padStart(5, '0')}.png` });
}
await browser.close();
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', `${dir}/f%05d.png`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', out]);
// contact sheet: every 6th frame
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', out, '-vf', `select='not(mod(n\\,6))',scale=320:-1,tile=5x${Math.ceil(N / 30)}`, '-frames:v', '1', out.replace(/\.mp4$/, '-sheet.jpg')]);
rmSync(dir, { recursive: true });
console.log(errors.length ? 'PAGE ERRORS:\n' + errors.join('\n') : 'ok', out);
