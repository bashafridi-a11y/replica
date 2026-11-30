// Renders resources/brand/mark.svg to the PNG sizes the app, installers and favicon need.
import { createRequire } from 'module';
import { execSync } from 'child_process';
// prefer a globally installed Playwright (matches the system browser), else the project's
const require = createRequire(import.meta.url);
let chromium;
try {
  chromium = require(require('path').join(execSync('npm root -g').toString().trim(), 'playwright')).chromium;
} catch {
  chromium = require('playwright').chromium;
}
import fs from 'fs';
import path from 'path';
const svg = fs.readFileSync('resources/brand/mark.svg', 'utf8');
const out = 'resources/brand';
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: path.join(out, `icon-${size}.png`), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
// iOS wants a 1024 icon with no transparency: same art on an opaque square
await page.setViewportSize({ width: 1024, height: 1024 });
await page.setContent(`<html><body style="margin:0;background:#6d4cff">${svg.replace('rx="228"', 'rx="0"').replace('<svg ', '<svg width="1024" height="1024" ')}</body></html>`);
await page.screenshot({ path: path.join(out, 'icon-ios-1024.png'), clip: { x: 0, y: 0, width: 1024, height: 1024 } });
await browser.close();
console.log('icons written');
