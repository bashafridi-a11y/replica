// Master files for other editors: ProRes and DNxHR .mov exports with uncompressed sound.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
const probe = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]).toString());

test('export ProRes and DNxHR master files', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-master-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'sine=f=440:d=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video]);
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

  for (const [codec, name, pix] of [['ProRes', 'prores', 'yuv422p10le'], ['DNxHR', 'dnxhd', 'yuv422p']] as const) {
    const out = path.join(tmp, `out-${name}.mov`);
    await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
    await page.getByTestId('export').click();
    const dlg = page.getByRole('dialog', { name: 'Export' });
    await dlg.getByRole('button', { name: 'Master file' }).click();
    await dlg.getByRole('button', { name: codec, exact: true }).click();
    await dlg.getByRole('button', { name: '720p' }).click();
    await page.getByTestId('export-start').click();
    await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
    await page.getByRole('button', { name: 'Done' }).click();
    const p = probe(out);
    const v = p.streams.find((s: any) => s.codec_type === 'video');
    const a = p.streams.find((s: any) => s.codec_type === 'audio');
    expect(v.codec_name).toBe(name);
    expect(v.pix_fmt).toBe(pix);
    expect(v.height).toBe(720);
    expect(a.codec_name).toBe('pcm_s16le');
    expect(Math.abs(Number(p.format.duration) - 2)).toBeLessThan(0.15);
    // the picture is the clip's blue
    const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-vf', 'crop=8:8:(iw-8)/2:(ih-8)/2,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    expect(Math.abs(raw[2] - 0xc0)).toBeLessThan(12);
  }
  expect(errors).toEqual([]);
  await app.close();
});
