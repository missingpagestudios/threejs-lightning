// Usage: node tools/shot.mjs <version> <out.png> [frames=120] [w=1280] [h=720] [extra query]
import { chromium } from 'playwright-core';
const [v, out, frames = '120', w = '1280', h = '720', extra = ''] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://127.0.0.1:8123/index.html?v=${v}&capture=1&w=${w}&h=${h}${extra}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
await page.evaluate((n) => window.__step(n), +frames);
await page.locator('canvas').screenshot({ path: out });
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
await browser.close();
