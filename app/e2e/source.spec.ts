// Source viewer and three-point editing: open a clip, mark in and out, insert and overwrite at the playhead.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());
const shape = async (page: Page) => (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.map((c: any) => [c.startMs, c.durationMs, c.inMs]);

test('mark in and out in the source viewer, then insert and overwrite', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-src-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  expect(await shape(page)).toEqual([[0, 8000, 0]]);

  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-source').first().click();
  await expect(page.getByTestId('source-viewer')).toBeVisible();
  // mark 2 s to 3.5 s with the scrubber and I / O
  await page.getByTestId('source-scrub').fill('2000');
  await page.keyboard.press('i');
  await page.getByTestId('source-scrub').fill('3500');
  await page.getByTestId('source-out').click();
  expect((await st(page)).source).toMatchObject({ inMs: 2000, outMs: 3500 });

  // insert at 1 s: the clip opens up
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(1000));
  await page.getByTestId('source-insert').click();
  expect(await shape(page)).toEqual([[0, 1000, 0], [1000, 1500, 2000], [2500, 7000, 1000]]);
  // overwrite at 5 s: nothing moves
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(5000));
  await page.keyboard.press('.');
  expect(await shape(page)).toEqual([[0, 1000, 0], [1000, 1500, 2000], [2500, 2500, 1000], [5000, 1500, 2000], [6500, 3000, 5000]]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await shape(page)).toEqual([[0, 8000, 0]]);
  expect(errors).toEqual([]);
  await app.close();
});
