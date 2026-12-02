// Smooth slow motion: a 10 fps clip slowed to 0.25x shows new in-between frames, not the same frame repeated.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
/** How many different positions the moving box takes in the first second (repeated frames add none). */
function distinctFrames(file: string): number {
  const W = 320;
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-t', '1', '-an', '-vf', `scale=${W}:-2,format=gray`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 26 });
  const H = Math.round((W * 9) / 16 / 2) * 2;
  const pos = new Set<number>();
  for (let f = 0; f + W * H <= raw.length; f += W * H) {
    const row = f + Math.round(H / 2) * W; // the box crosses the middle row
    let sum = 0, n = 0;
    for (let x = 0; x < W; x++) if (raw[row + x] > 128) { sum += x; n++; }
    if (n) pos.add(Math.round(sum / n));
  }
  return pos.size;
}

async function exportTo(page: Page, app: any, file: string) {
  await app.evaluate(({ dialog }: any, f: string) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, file);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Done' }).click();
}

test('smooth slow motion makes in-between frames', async () => {
  test.setTimeout(300_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-smooth-'));
  const video = path.join(tmp, 'v.mp4');
  // a box moving steadily across, 10 frames a second
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2', '-f', 'lavfi', '-i', 'color=c=white:s=40x60:r=10:d=2', '-filter_complex', "[0][1]overlay=x='mod(t*120,280)':y=60", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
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
  await page.evaluate(() => {
    const s = (window as unknown as W).__rw.store.getState();
    const c = s.project.tracks.find((t: any) => t.kind === 'main').clips[0];
    s.select([c.id]);
    s.commit((p: any) => ({ ...p, tracks: p.tracks.map((t: any) => (t.kind === 'main' ? { ...t, clips: [{ ...c, speed: { rate: 0.25, keepPitch: true }, durationMs: 8000 }] } : t)) }));
  });
  const plain = path.join(tmp, 'plain.mp4');
  await exportTo(page, app, plain);

  await page.getByTestId('insp-tab-speed').click();
  await page.getByTestId('smooth-slow').check();
  await expect.poll(async () => !!(await st(page)).assets[0].variants?.smooth, { timeout: 180_000 }).toBe(true);
  const smooth = path.join(tmp, 'smooth.mp4');
  await exportTo(page, app, smooth);

  const a = distinctFrames(plain);
  const b = distinctFrames(smooth);
  console.log(`distinct frames in 1 s: plain ${a}, smooth ${b}`);
  expect(a).toBeLessThanOrEqual(4);
  expect(b).toBeGreaterThanOrEqual(8);
  expect(errors).toEqual([]);
  await app.close();
});
