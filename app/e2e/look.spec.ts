// Age & figure: face retouch and body shape on real photos of people (MediaPipe test images, Apache-2.0).
// Tracking must find the person, the sliders must change the picture where the person is, and the export must
// match the preview.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
/** an image as a small grid of RGB values (via ffmpeg), for comparing pictures */
function grid(file: string, w = 48, h = 27): number[] {
  return [...execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])];
}
const meanDiff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
const maxDiff = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

test('face retouch and body shape: tracking, visible change, export matches preview', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-look-'));
  const portrait = path.join(root, 'tests', 'fixtures', 'portrait.jpg');
  const pose = path.join(root, 'tests', 'fixtures', 'pose.jpg');
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = (f: string[]) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, f);
  const shot = async (name: string) => {
    await page.waitForTimeout(500);
    const f = path.join(tmp, `${name}.png`);
    await page.getByTestId('preview-canvas').screenshot({ path: f });
    return f;
  };
  // select the clip and put the playhead inside it (after adding, it sits at the clip's end)
  const selectFirst = () => page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });

  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-1:1').click();
  await page.getByTestId('create-project').click();
  await open([portrait]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await selectFirst();
  await page.getByTestId('insp-tab-look').click();

  // face: track once, then each slider changes the picture
  await page.getByTestId('track-face').click();
  await expect(page.getByTestId('rt-smooth')).toBeVisible({ timeout: 60_000 });
  const track = JSON.parse(fs.readFileSync((await st(page)).assets[0].variants.face, 'utf8'));
  expect(track.frames[0]).not.toBeNull(); // a face was found
  const before = grid(await shot('face-before'), 96, 96);
  await page.getByTestId('rt-eyes').fill('100');
  await page.getByTestId('rt-slim').fill('100');
  const after = grid(await shot('face-after'), 96, 96);
  expect(maxDiff(before, after)).toBeGreaterThan(30); // the face changed somewhere
  await page.getByTestId('rt-smooth').fill('80');
  await page.getByTestId('rt-whiten').fill('80');
  const retouched = await shot('face-retouched');
  expect((await st(page)).tracks.find((t: any) => t.kind === 'main').clips[0].retouch).toMatchObject({ eyes: 1, slimFace: 1, smooth: 0.8, whiten: 0.8 });

  // export matches the preview
  const out = path.join(tmp, 'face.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '720p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toHaveCount(0);
  const frame = path.join(tmp, 'face-export.png');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5', '-i', out, '-frames:v', '1', frame]);
  expect(meanDiff(grid(retouched, 64, 64), grid(frame, 64, 64))).toBeLessThan(6);

  // body: a full-length photo; longer legs stretch the lower half
  await open([pose]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); });
  await page.keyboard.press('Delete');
  await page.getByTestId('asset').nth(1).hover();
  await page.getByTestId('asset-add').nth(1).click();
  await selectFirst();
  await page.getByTestId('insp-tab-look').click();
  await page.getByTestId('track-pose').click();
  await expect(page.getByTestId('fg-legs')).toBeVisible({ timeout: 60_000 });
  const b0 = grid(await shot('body-before'), 96, 96);
  await page.getByTestId('fg-legs').fill('100');
  await page.getByTestId('fg-waist').fill('100');
  const b1 = grid(await shot('body-after'), 96, 96);
  // rows above the hips barely change; rows near the bottom do
  const rowDiff = (y0: number, y1: number) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 96 * 3; x++) { s += Math.abs(b0[y * 288 + x] - b1[y * 288 + x]); n++; } return s / n; };
  expect(rowDiff(70, 96)).toBeGreaterThan(rowDiff(0, 20) + 2);
  fs.mkdirSync(path.join(root, 'test-results', 'look'), { recursive: true });
  for (const f of ['face-before', 'face-retouched', 'body-before', 'body-after']) fs.copyFileSync(path.join(tmp, `${f}.png`), path.join(root, 'test-results', 'look', `${f}.png`));
  expect(errors).toEqual([]);
  await app.close();
});
