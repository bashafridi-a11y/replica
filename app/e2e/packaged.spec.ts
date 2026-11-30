// Smoke test of an installed/unpacked build (opt-in: PACKAGED=path/to/executable).
// PATH is emptied so the app can only use the ffmpeg it ships with.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

type W = { __rw: { store: { getState(): any } } };

test('packaged build: import, preview, background removal, export with bundled ffmpeg', async () => {
  test.skip(!process.env.PACKAGED, 'set PACKAGED to the built executable');
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-pkg-'));
  const clip = path.join(tmp, 'clip.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const app = await electron.launch({
    executablePath: path.resolve(process.env.PACKAGED!),
    args: ['--no-sandbox'],
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), PATH: '/nonexistent', FFMPEG_PATH: '', FFPROBE_PATH: '' },
  });
  const page = await app.firstWindow();
  expect(page.url()).toBe('app://bundle/index.html');
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, clip);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset').or(page.locator('.toast.error'))).toBeVisible({ timeout: 30_000 });
  if (await page.locator('.toast.error').isVisible()) throw new Error(`import failed: ${await page.locator('.toast.error').innerText()}`);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  expect((await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets[0].filmstripPath))).toBeTruthy(); // bundled ffmpeg ran
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('remove-bg').click(); // MediaPipe wasm from app://, model from resources/models
  await expect.poll(async () => !!(await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets[0].variants?.matte)), { timeout: 120_000 }).toBe(true);
  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  expect(fs.statSync(out).size).toBeGreaterThan(1000);
  await app.close();
});
