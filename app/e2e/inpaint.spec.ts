// AI eraser with a stand-in model (KEEPFRAME_INPAINT_STUB): processing a video and a photo, the processed copy used
// in preview and export, and "process again" after an area moves. The real model is tested in CI (inpaint-real).
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
async function px(page: Page, fx: number, fy: number) {
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(([x, y]) => (window as unknown as W).__previewPixel(x, y).slice(0, 3), [fx, fy]);
}
function filePx(file: string, sec: number, fx: number, fy: number, w: number, h: number) {
  const b = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${Math.floor(fx * w)}:${Math.floor(fy * h)}`, '-f', 'rawvideo', 'pipe:1']);
  return [b[0], b[1], b[2]];
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const BG = [0x40, 0x60, 0x80];

test('AI eraser: process a video and a photo; processed copy in preview and export; stale after a change', async () => {
  test.setTimeout(300_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-inp-'));
  const still = path.join(tmp, 'still.mp4');
  const photo = path.join(tmp, 'photo.png');
  ff(['-f', 'lavfi', '-i', 'color=c=0x406080:s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-shortest', '-vf', 'drawbox=x=300:y=160:w=40:h=40:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', '-c:a', 'aac', still]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x406080:s=640x360', '-frames:v', '1', '-vf', 'drawbox=x=300:y=160:w=40:h=40:color=white:t=fill', photo]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_ALLOW_RESEARCH_MODELS: '1', KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_INPAINT_STUB: '1' } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = (f: string[]) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, f);
  const clip = () => page.evaluate(() => (window as unknown as W).__rw.store.getState().project.tracks.find((t: any) => t.kind === 'main').clips[0]);
  const aiArea = async () => {
    await page.getByTestId('insp-tab-video').click();
    await page.getByTestId('erase-add').click();
    await page.getByTestId('erase-method').last().selectOption('ai');
    await page.getByTestId('erase-x').last().fill('50');
    await page.getByTestId('erase-y').last().fill('50');
    await page.getByTestId('erase-w').last().fill('12');
    await page.getByTestId('erase-h').last().fill('20');
  };
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();

  // video
  await open([still, photo]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(2);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  await aiArea();
  await page.getByTestId('inpaint-process').click();
  await expect(page.getByTestId('inpaint-done')).toBeVisible({ timeout: 120_000 });
  const baked = (await clip()).eraseBaked;
  expect(fs.existsSync(baked.file)).toBe(true);
  expect(near(filePx(baked.file, 1, 0.5, 0.5, 640, 360), BG, 16)).toBe(true); // the square is gone in the processed copy
  expect(near(await px(page, 0.5, 0.5), BG, 16)).toBe(true); // and in the preview
  // the processed copy keeps the sound
  expect(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', baked.file]).toString().trim()).toBe('audio');
  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '720p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Done' }).click();
  expect(near(filePx(out, 1, 0.5, 0.5, 1280, 720), BG, 18)).toBe(true);
  // moving the area makes the processed copy stale: it's no longer used, and the button comes back
  await page.getByTestId('erase-x').last().fill('30');
  await expect(page.getByTestId('inpaint-process')).toBeVisible();
  await expect(page.getByTestId('erase-ai')).toContainText('changed since it was processed');

  // photo
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); });
  await page.keyboard.press('Delete');
  await page.getByTestId('asset').nth(1).hover();
  await page.getByTestId('asset-add').nth(1).click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  await aiArea();
  await page.getByTestId('inpaint-process').click();
  await expect(page.getByTestId('inpaint-done')).toBeVisible({ timeout: 60_000 });
  const pb = (await clip()).eraseBaked;
  expect(pb.file.endsWith('.png')).toBe(true);
  expect(near(await px(page, 0.5, 0.5), BG, 16)).toBe(true);
  expect(errors).toEqual([]);
  await app.close();
});

test('AI eraser: the native runtime (onnxruntime-node) loads in the app and runs every frame', async () => {
  test.setTimeout(180_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-inpn-'));
  const models = path.join(tmp, 'models');
  fs.mkdirSync(models);
  // a tiny model with LaMa's inputs and outputs: picture outside the mask, mid-grey inside, 0..255
  fs.copyFileSync(path.join(root, 'tests', 'fixtures', 'tiny-inpaint.onnx'), path.join(models, 'lama_fp32.onnx'));
  const still = path.join(tmp, 'still.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=0x406080:s=640x360:r=30:d=2', '-vf', 'drawbox=x=300:y=160:w=40:h=40:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', still]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_ALLOW_RESEARCH_MODELS: '1', KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_MODELS: models } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [still]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  expect(await page.evaluate(() => (window as any).api?.inpaintNative?.() ?? null)).not.toBe(false);
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('erase-add').click();
  await page.getByTestId('erase-method').selectOption('ai');
  await page.getByTestId('erase-x').fill('50');
  await page.getByTestId('erase-y').fill('50');
  await page.getByTestId('erase-w').fill('12');
  await page.getByTestId('erase-h').fill('20');
  const t0 = Date.now();
  await page.getByTestId('inpaint-process').click();
  await expect(page.getByTestId('inpaint-done')).toBeVisible({ timeout: 120_000 });
  console.log(`native: 60 frames in ${Date.now() - t0} ms`);
  const baked = (await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.tracks.find((t: any) => t.kind === 'main').clips[0])).eraseBaked;
  // the tiny model paints the area mid-grey: proof the native model ran on the frames
  for (const sec of [0.2, 1.5]) expect(near(filePx(baked.file, sec, 0.5, 0.5, 640, 360), [128, 128, 128], 12)).toBe(true);
  expect(near(filePx(baked.file, 1, 0.05, 0.05, 640, 360), BG, 12)).toBe(true); // outside: untouched
  expect(errors).toEqual([]);
  await app.close();
});

test('AI eraser without the native runtime (Intel Macs): WebAssembly reads the downloaded model', async () => {
  test.setTimeout(180_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-inpw-'));
  const models = path.join(tmp, 'models');
  fs.mkdirSync(models);
  // a tiny model with LaMa's inputs and outputs: picture outside the mask, mid-grey inside, 0..255
  fs.copyFileSync(path.join(root, 'tests', 'fixtures', 'tiny-inpaint.onnx'), path.join(models, 'lama_fp32.onnx'));
  const still = path.join(tmp, 'still.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=0x406080:s=640x360:r=30:d=2', '-vf', 'drawbox=x=300:y=160:w=40:h=40:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', still]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_ALLOW_RESEARCH_MODELS: '1', KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_MODELS: models, KEEPFRAME_NO_NATIVE_AI: '1' } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [still]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[0].id]); s.setPlayhead(1000); });
  // the model sits outside the projects folder, as in a real install (this was refused before: BUG-7)
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('erase-add').click();
  await page.getByTestId('erase-method').selectOption('ai');
  await page.getByTestId('erase-x').fill('50');
  await page.getByTestId('erase-y').fill('50');
  await page.getByTestId('erase-w').fill('12');
  await page.getByTestId('erase-h').fill('20');
  const t0 = Date.now();
  await page.getByTestId('inpaint-process').click();
  await expect(page.getByTestId('inpaint-done')).toBeVisible({ timeout: 120_000 });
  console.log(`wasm: 60 frames in ${Date.now() - t0} ms`);
  const baked = (await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.tracks.find((t: any) => t.kind === 'main').clips[0])).eraseBaked;
  // the tiny model paints the area mid-grey: proof the native model ran on the frames
  for (const sec of [0.2, 1.5]) expect(near(filePx(baked.file, sec, 0.5, 0.5, 640, 360), [128, 128, 128], 12)).toBe(true);
  expect(near(filePx(baked.file, 1, 0.05, 0.05, 640, 360), BG, 12)).toBe(true); // outside: untouched
  expect(errors).toEqual([]);
  await app.close();
});
