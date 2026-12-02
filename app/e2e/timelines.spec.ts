// Several timelines and compound clips: fold clips into a compound (it plays and exports what's inside), open it,
// make and copy timelines, and undo each step.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const main = (p: any) => p.tracks.find((t: any) => t.kind === 'main').clips;
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
/** Average colour of the middle of a frame of a video file. */
function px(file: string, sec: number): number[] {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', 'crop=8:8:(iw-8)/2:(ih-8)/2,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [...raw];
}

test('compound clips and several timelines', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-tl-'));
  const red = path.join(tmp, 'red.mp4');
  const blue = path.join(tmp, 'blue.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', red]);
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blue]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [red, blue]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  for (const i of [0, 1]) {
    await page.getByTestId('asset').nth(i).hover();
    await page.getByTestId('asset-add').nth(i).click();
  }
  await expect.poll(async () => main(await st(page)).length).toBe(2);
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select(s.project.tracks.find((t: any) => t.kind === 'main').clips.map((c: any) => c.id)); s.setPlayhead(0); });

  // fold both into a compound clip with Alt+G
  await page.keyboard.press('Alt+g');
  let p = await st(page);
  expect(main(p).length).toBe(1);
  expect(main(p)[0].kind).toBe('compound');
  expect(main(p)[0].durationMs).toBe(6000);
  await expect(page.getByTestId('clip').first()).toContainText('Compound clip 1');

  // it exports what is inside: red, then blue
  const mp4 = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, mp4);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const [r1, , b1] = px(mp4, 1);
  const [r2, , b2] = px(mp4, 4.5);
  expect(r1).toBeGreaterThan(200);
  expect(b1).toBeLessThan(60);
  expect(b2).toBeGreaterThan(200);
  expect(r2).toBeLessThan(60);

  // double-click opens the inside; the picker takes us back
  await page.getByTestId('clip').first().dblclick();
  p = await st(page);
  expect(main(p).length).toBe(2);
  await expect(page.getByTestId('tl-select')).toHaveValue(p.timelineId);
  await page.getByTestId('tl-select').selectOption('tl_main');
  expect(main(await st(page))[0].kind).toBe('compound');

  // a new empty timeline, a copy of this one, and undo
  await page.getByTestId('tl-new').click();
  expect(main(await st(page)).length).toBe(0);
  await page.getByTestId('tl-select').selectOption('tl_main');
  await page.getByTestId('tl-duplicate').click();
  p = await st(page);
  expect(p.timelineName).toBe('Timeline 1 copy');
  expect(main(p)[0].kind).toBe('compound');
  await expect(page.getByTestId('tl-select').locator('option')).toHaveCount(4); // main, compound inside, new, copy
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('tl-select').locator('option')).toHaveCount(3);
  // rename (an in-app prompt: Electron has no window.prompt)
  await page.getByTestId('tl-rename').click();
  await page.getByTestId('ask-input').fill('Director cut');
  await page.getByTestId('ask-ok').click();
  await expect.poll(async () => (await st(page)).timelineName).toBe('Director cut');
  expect(errors).toEqual([]);
  await app.close();
});
