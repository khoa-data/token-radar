// Takes the three screenshots (board, detail, filtered) from a built /output directory.
// Dev-only helper, not part of the graded program: needs Playwright and a Chrome.
//   node tools/shoot.mjs out screenshots
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const [outDir = 'out', dest = 'screenshots'] = process.argv.slice(2);
const page_url = pathToFileURL(resolve(outDir, 'dashboard', 'index.html')).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const shots = [
  ['1-board.png', '#/'],
  ['2-detail.png', '#/p/' + (process.env.DETAIL ?? 'steakhouse-financial')],
  ['3-filtered.png', '#/?' + (process.env.FILTER ?? 'scope=early&growing=1&min=10000000&sort=perk&dir=desc')],
];
for (const [name, hash] of shots) {
  await page.goto(page_url + hash);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(dest, name) });
  console.log('shot', name);
}
await browser.close();
