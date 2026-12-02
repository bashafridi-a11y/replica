// Split at shot changes: a video made of three shots (red, blue, a test pattern) splits into three clips at the
// changes, in one undo step.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const main = (p: any) => p.tracks.find((t: any) => t.kind === 'main').clips;

test('split a clip at its shot changes; one undo', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-sc-'));
  const video = path.join(tmp, 'shots.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=30:d=2', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=2',
    '-filter_complex', '[0][1][2]concat=n=3:v=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); });
  await page.getByTestId('insp-tab-speed').click();
  await page.getByTestId('split-scenes').click();
  await expect.poll(async () => main(await st(page)).length, { timeout: 30_000 }).toBe(3);
  const clips = main(await st(page));
  expect(Math.abs(clips[1].startMs - 2000)).toBeLessThanOrEqual(40);
  expect(Math.abs(clips[2].startMs - 4000)).toBeLessThanOrEqual(40);
  expect(clips[2].inMs).toBe(clips[2].startMs); // each part still shows its own part of the video
  await page.keyboard.press('Control+z');
  expect(main(await st(page)).length).toBe(1);
  expect(errors).toEqual([]);
  await app.close();
});
