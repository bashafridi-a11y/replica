// Colour grading: auto colour removes a cast, a curve darkens, a wheel tints, scopes draw, and the export matches
// the preview.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const pix = async (page: Page) => {
  await page.waitForTimeout(150);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(() => (window as unknown as W).__previewPixel(0.5, 0.5).slice(0, 3));
};
const clipColor = async (page: Page) => (await st(page)).tracks.find((t: any) => t.kind === 'main').clips[0].color;

test('curves, wheels, auto colour and scopes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-grade-'));
  const video = path.join(tmp, 'cast.mp4');
  // a blue-tinted gradient with a bit of everything from dark to light
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', "gradients=s=320x240:c0=0x203060:c1=0xa0a8e0:d=3:speed=0.00001", '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', video]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  const before = await pix(page);
  expect(before[2] - before[0]).toBeGreaterThan(30); // bluish

  // auto colour: the cast goes
  await page.getByTestId('insp-tab-color').click();
  await page.getByTestId('auto-colour').click();
  await expect.poll(async () => !!(await clipColor(page))?.curves).toBe(true);
  const auto = await pix(page);
  expect(Math.abs(auto[2] - auto[0])).toBeLessThan(Math.abs(before[2] - before[0]) / 2);

  // drag the master curve's top point down: darker, as one undo step
  const box = (await page.getByTestId('curve-box').boundingBox())!;
  const pts = page.getByTestId('curve-point');
  const top = (await pts.last().boundingBox())!;
  await page.mouse.move(top.x + top.width * 0.3, top.y + top.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(top.x + top.width * 0.3, box.y + box.height * 0.5, { steps: 5 });
  await page.mouse.up();
  const darker = await pix(page);
  expect(darker[0] + darker[1] + darker[2]).toBeLessThan(auto[0] + auto[1] + auto[2] - 40);
  await page.keyboard.press('Control+z');
  const undone = await pix(page);
  expect(Math.abs(undone[0] - auto[0])).toBeLessThanOrEqual(3);

  // gain wheel pushed towards red: warmer
  await page.getByTestId('wheel-gain').scrollIntoViewIfNeeded();
  const wheel = (await page.getByTestId('wheel-gain').boundingBox())!;
  await page.mouse.move(wheel.x + wheel.width / 2, wheel.y + wheel.height / 2);
  await page.mouse.down();
  await page.mouse.move(wheel.x + wheel.width - 4, wheel.y + wheel.height / 2, { steps: 4 });
  await page.mouse.up();
  const warm = await pix(page);
  expect(warm[0] - warm[2]).toBeGreaterThan(auto[0] - auto[2] + 15);

  // scopes draw something
  await page.getByTestId('scopes').selectOption('waveform');
  await expect.poll(() => page.evaluate(() => {
    const c = document.querySelector('[data-testid="scope-canvas"]') as HTMLCanvasElement | null;
    if (!c || !c.width) return 0;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 40) lit++;
    return lit;
  }), { timeout: 5000 }).toBeGreaterThan(100);

  // the export matches the preview
  const mp4 = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, mp4);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', mp4, '-frames:v', '1', '-vf', 'crop=8:8:(iw-8)/2:(ih-8)/2,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  for (let k = 0; k < 3; k++) expect(Math.abs(raw[k] - warm[k])).toBeLessThanOrEqual(12);
  expect(errors).toEqual([]);
  await app.close();
});
