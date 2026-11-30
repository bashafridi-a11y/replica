// App icons for iOS and Android from the shared brand mark (app/resources/brand/mark.svg).
import { execSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(require('path').join(execSync('npm root -g').toString().trim(), 'playwright'));
const svg = fs.readFileSync('../app/resources/brand/mark.svg', 'utf8');
const sized = (s, n) => s.replace('<svg ', `<svg width="${n}" height="${n}" `);
const browser = await chromium.launch();
const page = await browser.newPage();
async function shot(html, n, file, transparent) {
  await page.setViewportSize({ width: n, height: n });
  await page.setContent(`<html><body style="margin:0;background:${transparent ? 'transparent' : '#6d4cff'}">${html}</body></html>`);
  await page.screenshot({ path: file, omitBackground: transparent, clip: { x: 0, y: 0, width: n, height: n } });
}
// iOS: square, opaque (the system rounds the corners)
await shot(sized(svg.replace('rx="228"', 'rx="0"'), 1024), 1024, 'assets/icon.png', false);
// Android adaptive foreground: the white mark only, inside the 66% safe zone; background colour is in app.json
const fg = svg.replace(/<rect[^>]*\/>/, '').replace('viewBox="0 0 1024 1024"', 'viewBox="-256 -256 1536 1536"');
await shot(sized(fg, 1024), 1024, 'assets/adaptive-icon.png', true);
// splash and web favicon: the rounded mark
await shot(sized(svg, 512), 512, 'assets/splash-icon.png', true);
await shot(sized(svg, 48), 48, 'assets/favicon.png', true);
await browser.close();
console.log('mobile icons written');
