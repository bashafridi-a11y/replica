// Roll, slip and slide with the mouse on the main track: each changes only what it should, as one undo step.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());
const shape = async (page: Page) => (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.map((c: any) => [c.startMs, c.durationMs, c.inMs]);

async function drag(page: Page, from: { x: number; y: number }, dx: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(from.x + (dx * i) / 5, from.y);
  await page.mouse.up();
}

test('roll, slip and slide with the mouse', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-trim-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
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
  // three 3 s clips from 2 s into the video, back to back (made from real clips added from the media panel)
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('asset').first().hover();
    await page.getByTestId('asset-add').first().click();
  }
  await expect.poll(async () => (await shape(page)).length).toBe(3);
  await page.evaluate(() => {
    const s = (window as unknown as W).__rw.store.getState();
    s.commit((p: any) => ({ ...p, tracks: p.tracks.map((t: any) => (t.kind === 'main' ? { ...t, clips: t.clips.map((c: any, i: number) => ({ ...c, startMs: i * 3000, durationMs: 3000, inMs: 2000 })) } : t)) }));
    s.setZoom(100); // 100 px a second
  });
  const before = await shape(page);
  expect(before).toEqual([[0, 3000, 2000], [3000, 3000, 2000], [6000, 3000, 2000]]);
  const clip = (i: number) => page.getByTestId('clip').nth(i);

  // roll: drag the end of the first clip 1 s right
  await page.getByTestId('tool-roll').click();
  const e0 = await clip(0).getByTestId('trim-end').boundingBox();
  // grab the handle away from the cut's add-transition button
  await drag(page, { x: e0!.x + 2, y: e0!.y + e0!.height * 0.8 }, 100);
  let s = await shape(page);
  expect(Math.abs(s[0][1] - 4000)).toBeLessThanOrEqual(50);
  expect(s[1][0]).toBe(s[0][1]); // the next clip starts where the first ends
  expect(s[1][1] + s[0][1]).toBe(6000); // together as long as before
  expect(s[2]).toEqual([6000, 3000, 2000]); // the third clip didn't move
  await page.keyboard.press('Control+z');
  expect(await shape(page)).toEqual(before);

  // slip: drag the middle clip left 1 s: it shows 1 s later in the video, same place and length
  await page.keyboard.press('y');
  const b1 = await clip(1).boundingBox();
  await drag(page, { x: b1!.x + b1!.width / 2, y: b1!.y + b1!.height / 2 }, -100);
  s = await shape(page);
  expect(s[1][0]).toBe(3000);
  expect(s[1][1]).toBe(3000);
  expect(Math.abs(s[1][2] - 3000)).toBeLessThanOrEqual(50);
  await page.keyboard.press('Control+z');

  // slide: drag the middle clip 0.5 s right: the first grows, the last shrinks, the middle keeps its content
  await page.getByTestId('tool-slide').click();
  const b2 = await clip(1).boundingBox();
  await drag(page, { x: b2!.x + b2!.width / 2, y: b2!.y + b2!.height / 2 }, 50);
  s = await shape(page);
  expect(Math.abs(s[0][1] - 3500)).toBeLessThanOrEqual(50);
  expect(s[1][1]).toBe(3000);
  expect(s[1][2]).toBe(2000);
  expect(s[2][0] + s[2][1]).toBe(9000); // the end of the timeline stays
  await page.keyboard.press('Control+z');
  expect(await shape(page)).toEqual(before);
  expect(errors).toEqual([]);
  await app.close();
});
