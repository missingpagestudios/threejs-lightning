// Usage: node tools/audio.mjs <out.wav> <seconds> [startSec=0] [extra query]
// Steps the "ours" lab through the timeline (no screenshots), then renders the
// thunder + rain track offline and trims it to [start, start+seconds].
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [out, secs, start = '0', extra = ''] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
await page.goto(`http://127.0.0.1:8123/index.html?v=ours&capture=1&w=320&h=180${extra}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
const total = +start + +secs;
await page.evaluate((n) => window.__step(n), Math.round(total * 60));
const b64 = await page.evaluate((t) => window.__fx.renderAudio(t + 8), total);
await browser.close();
writeFileSync('/tmp/_full.wav', Buffer.from(b64, 'base64'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', start, '-t', secs, '-i', '/tmp/_full.wav', out]);
console.log('ok', out);
