// Magic eraser: clean plate removes something moving through a still shot; Fill removes a still mark on a plain
// background. Checked in the preview and in the exported file.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
async function px(page: Page, fx: number, fy: number) {
  await page.waitForTimeout(150);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(([x, y]) => (window as unknown as W).__previewPixel(x, y).slice(0, 3), [fx, fy]);
}
function filePx(file: string, sec: number, fx: number, fy: number, w: number, h: number) {
  const b = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${Math.floor(fx * w)}:${Math.floor(fy * h)}`, '-f', 'rawvideo', 'pipe:1']);
  return [b[0], b[1], b[2]];
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const red = (c: number[]) => c[0] > 180 && c[1] < 80 && c[2] < 80;

test('magic eraser: clean plate and fill, preview and export', async () => {
  test.setTimeout(300_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-erase-'));
  const walk = path.join(tmp, 'walk.mp4');
  const still = path.join(tmp, 'still.mp4');
  // a red square crossing still colour bars (x = 100 px/s), and a white square on a plain background
  ff(['-f', 'lavfi', '-i', 'smptebars=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', 'color=c=red:s=60x60:r=30:d=6', '-filter_complex', "[0][1]overlay=x='t*100':y=150", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', walk]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x406080:s=640x360:r=30:d=4', '-vf', 'drawbox=x=300:y=160:w=40:h=40:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', still]);
  const bars = path.join(tmp, 'bars.mp4');
  ff(['-f', 'lavfi', '-i', 'smptebars=s=640x360:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', bars]);
  // the square's centre at 1.5 s: x = 150+30 = 180, y = 180  -> fractions of the 640x360 frame
  const fx = 180 / 640, fy = 180 / 360;
  const truth = filePx(bars, 0.5, fx, fy, 640, 360); // what the bars look like there

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = (f: string[]) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, f);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await open([walk]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1500); });
  expect(red(await px(page, fx, fy))).toBe(true); // the square is there

  // clean plate: one area over the square's position
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('erase-add').click();
  await expect.poll(async () => !!(await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets[0].variants?.plate)), { timeout: 60_000 }).toBe(true);
  await page.getByTestId('erase-x').fill(String(Math.round(fx * 100)));
  await page.getByTestId('erase-y').fill(String(Math.round(fy * 100)));
  await page.getByTestId('erase-w').fill('16');
  await page.getByTestId('erase-h').fill('26');
  await expect(page.getByTestId('erase-oval')).toHaveCount(1);
  const erased = await px(page, fx, fy);
  expect(red(erased)).toBe(false);
  expect(near(erased, truth, 24)).toBe(true); // the bars show through

  // export: the same
  const out = path.join(tmp, 'walk-out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '720p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Done' }).click();
  const exported = filePx(out, 1.5, fx, fy, 1280, 720);
  expect(red(exported)).toBe(false);
  expect(near(exported, truth, 28)).toBe(true);

  // fill: a still white square on a plain background
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); });
  await page.keyboard.press('Delete');
  await open([still]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').nth(1).hover();
  await page.getByTestId('asset-add').nth(1).click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  const cx = 320 / 640, cy = 180 / 360;
  const white = await px(page, cx, cy);
  expect(white.every((v) => v > 200)).toBe(true);
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('erase-add').click();
  await page.getByTestId('erase-method').selectOption('fill');
  await page.getByTestId('erase-x').fill('50');
  await page.getByTestId('erase-y').fill('50');
  await page.getByTestId('erase-w').fill('12');
  await page.getByTestId('erase-h').fill('20');
  const filled = await px(page, cx, cy);
  expect(near(filled, [0x40, 0x60, 0x80], 20)).toBe(true);
  fs.mkdirSync(path.join(root, 'test-results', 'eraser'), { recursive: true });
  await page.getByTestId('preview-canvas').screenshot({ path: path.join(root, 'test-results', 'eraser', 'fill.png') });
  expect(errors).toEqual([]);
  await app.close();
});
