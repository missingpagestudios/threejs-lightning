// Usage: node tools/thunder-times.mjs <seconds> [extra query]  -> JSON list of thunder arrival times
import { chromium } from 'playwright-core';
const [secs, extra = ''] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
await page.goto(`http://127.0.0.1:8123/index.html?v=ours&capture=1&w=320&h=180${extra}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
await page.evaluate((n) => window.__step(n), Math.round(+secs * 60));
console.log(JSON.stringify(await page.evaluate(() => window.__fx.thunderTimes()), null, 1));
await browser.close();
