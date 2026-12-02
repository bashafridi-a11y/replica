// Colour match: a reddish shot matched to a bluish one takes on its colour (and stays editable as curves).
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const pix = async (page: Page) => {
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(() => (window as unknown as W).__previewPixel(0.5, 0.5).slice(0, 3));
};

test("match one shot's colour to another", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-cm-'));
  const make = (name: string, c0: string, c1: string) => {
    const f = path.join(tmp, name);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=320x240:c0=${c0}:c1=${c1}:d=2:speed=0.00001`, '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', f]);
    return f;
  };
  const red = make('red.mp4', '0x401810', '0xe09070');
  const blue = make('blue.mp4', '0x102040', '0x7090e0');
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
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(3000));
  const target = await pix(page); // the blue shot, for reference
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  const before = await pix(page);
  expect(before[0] - before[2]).toBeGreaterThan(60); // red
  await page.getByTestId('insp-tab-color').click();
  const blueClip = await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.tracks.find((t: any) => t.kind === 'main').clips[1].id);
  await page.getByTestId('match-colour').selectOption(blueClip);
  await expect.poll(async () => !!(await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.tracks.find((t: any) => t.kind === 'main').clips[0].color?.curves))).toBe(true);
  const after = await pix(page);
  for (const k of [0, 1, 2]) expect(Math.abs(after[k] - target[k])).toBeLessThan(25);
  expect(errors).toEqual([]);
  await app.close();
});
