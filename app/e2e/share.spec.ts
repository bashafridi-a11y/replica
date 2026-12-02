// Share helper: after export, pick a platform; the file is checked against its limits, the caption is prepared and
// copied, and "Open" goes to the platform's own upload page in the browser.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');

test('share helper checks the export and prepares the caption', async () => {
  test.setTimeout(180_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-share-'));
  const clip = path.join(tmp, 'clip.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=25:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // record links instead of opening a browser
  await app.evaluate(({ shell }) => { (globalThis as any).opened = []; shell.openExternal = (async (u: string) => { (globalThis as any).opened.push(u); }) as never; });
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [clip]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-9:16').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();

  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }: any, f: string) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });

  // Reels: vertical, short, small: all good
  await page.getByTestId('share-reels').click();
  await expect(page.getByTestId('share-checks')).toContainText('Vertical video');
  await expect(page.getByTestId('share-checks').locator('.bad')).toHaveCount(0);
  await page.getByTestId('share-desc').fill('Cooking rice the easy way.');
  await page.getByTestId('share-tags').fill('food, #cooking rice');
  await expect(page.getByTestId('share-preview')).toContainText('#food #cooking #rice');
  await page.getByTestId('copy-text').click();
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('Cooking rice the easy way.');
  await page.getByTestId('share-open').click();
  await expect.poll(() => app.evaluate(() => (globalThis as any).opened)).toEqual(['https://www.instagram.com/']);

  // YouTube has a separate title
  await page.getByTestId('share-youtube').click();
  await expect(page.getByTestId('copy-title')).toBeVisible();
  // X: the caption is cut to 280 characters
  await page.getByTestId('share-x').click();
  await page.getByTestId('share-desc').fill('word '.repeat(100));
  await expect(page.getByText('Shortened to fit X’s limit.')).toBeVisible();
  expect(((await page.getByTestId('share-preview').textContent()) ?? '').length).toBeLessThanOrEqual(280);
  expect(errors).toEqual([]);
  await app.close();
});
