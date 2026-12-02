// Named markers become chapters: named in the Inspector, written into the exported MP4, copied for YouTube.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);

test('markers named in the Inspector become chapters in the exported MP4', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-ch-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=300:d=6', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  // markers at 2 s and 4 s
  for (const ms of [2000, 4000]) {
    await page.evaluate((t) => (window as unknown as W).__rw.store.getState().setPlayhead(t), ms);
    await page.getByTestId('marker').click();
  }
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().select([]));
  await expect(page.getByTestId('marker-row')).toHaveCount(2);
  await page.getByTestId('marker-name').nth(0).fill('Setup');
  await page.getByTestId('marker-name').nth(1).fill('Result');
  expect((await st(page)).markers).toEqual([{ t: 2000, name: 'Setup' }, { t: 4000, name: 'Result' }]);
  // two named markers + the opening = 3 chapters, but the first is only 2 s: YouTube would refuse them
  await expect(page.getByTestId('chapters-problem')).toContainText('10 seconds');

  const mp4 = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, mp4);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', mp4]).toString());
  expect(probe.chapters.map((c: any) => [Math.round(Number(c.start_time) * 1000), c.tags.title])).toEqual([[0, 'Intro'], [2000, 'Setup'], [4000, 'Result']]);
  expect(errors).toEqual([]);
  await app.close();
});
