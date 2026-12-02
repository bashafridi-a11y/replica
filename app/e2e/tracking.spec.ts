// Object tracking: box a moving object on the preview, then pixelate it and pin a title to it.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());
/** brightness spread over a 5×5 grid around (fx, fy): high on the checker, low once it's pixelated/blurred */
async function spread(page: Page, fx: number, fy: number) {
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(([x, y]) => {
    const v: number[] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const p = (window as unknown as W).__previewPixel(x + i * 0.007, y + j * 0.012); v.push((p[0] + p[1] + p[2]) / 3); }
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
  }, [fx, fy]);
}

test('track an object, pixelate it and pin a title to it', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-trk-'));
  const bg = path.join(tmp, 'bg.png');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x606870:s=640x360', '-vf', 'noise=alls=25', '-frames:v', '1', bg]);
  const obj = path.join(tmp, 'obj.png');
  // a 48×48 black and white checker
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=48x48', '-vf', "geq=lum='if(mod(floor(X/12)+floor(Y/12)\\,2)\\,250\\,10)':cb=128:cr=128", '-frames:v', '1', obj]);
  const video = path.join(tmp, 'moving.mp4');
  // the checker's centre goes from x=104 to x=504 at y=180 over 3 s
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', bg, '-loop', '1', '-i', obj, '-filter_complex', "[0][1]overlay=x='80+400*t/3':y=156,format=yuv420p", '-t', '3', '-r', '25', '-c:v', 'libx264', '-crf', '12', video]);

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [video]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(0); });
  await page.getByTestId('insp-tab-video').click();

  // box the checker at its first position: centre (104, 180) of 640×360
  await page.getByTestId('track-start').click();
  const r = (await page.getByTestId('preview-canvas').boundingBox())!;
  const at = (x: number, y: number) => ({ x: r.x + (x / 640) * r.width, y: r.y + (y / 360) * r.height });
  const a0 = at(80, 156);
  const a1 = at(128, 204);
  await page.mouse.move(a0.x, a0.y);
  await page.mouse.down();
  await page.mouse.move((a0.x + a1.x) / 2, (a0.y + a1.y) / 2);
  await page.mouse.move(a1.x, a1.y);
  await page.mouse.up();
  await expect(page.getByTestId('track-info')).toBeVisible({ timeout: 60_000 });
  const tr = (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips[0].tracking;
  // at 2 s the checker's centre is at x = 104 + 400·2/3 ≈ 371
  const p2 = tr.points.reduce((b: any, q: any) => (Math.abs(q.ms - 2000) < Math.abs(b.ms - 2000) ? q : b));
  expect(Math.abs(p2.x * 640 - 371)).toBeLessThan(8);
  expect(Math.abs(p2.y * 360 - 180)).toBeLessThan(8);

  // pixelate it: the checker turns flat where it is at 2 s, and stays sharp with it off
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(2000));
  const sharp = await spread(page, 371 / 640, 0.5);
  expect(sharp).toBeGreaterThan(60);
  await page.getByTestId('censor').selectOption('pixelate');
  const hidden = await spread(page, 371 / 640, 0.5);
  expect(hidden).toBeLessThan(sharp / 3);

  // a title pinned to it moves with it
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(0));
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Title').click();
  const textId = (await st(page)).selection[0];
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); });
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('pin-target').selectOption(textId);
  const text = (await st(page)).project.tracks.flatMap((t: any) => t.clips).find((c: any) => c.id === textId);
  const kx = text.keyframes.x;
  const first = kx[0].v;
  expect(text.startMs).toBe(0);
  const near2s = kx.find((k: any) => k.t === 2000);
  // the canvas is 1920 wide: 267 source px of movement in 2 s = 800 canvas px
  expect(Math.abs(near2s.v - first - 800)).toBeLessThan(40);
  expect(text.keyframes.y.every((k: any) => Math.abs(k.v - text.keyframes.y[0].v) < 20)).toBe(true);
  // one undo takes the pin away again
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await st(page)).project.tracks.flatMap((t: any) => t.clips).find((c: any) => c.id === textId).keyframes?.x).toBeUndefined();
  expect(errors).toEqual([]);
  await app.close();
});
