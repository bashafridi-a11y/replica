// Phase 2, part 2: LUT import, masks, auto-duck, stabilise, denoise, speed curves, typewriter text, HEVC export.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const seek = (page: Page, ms: number) => page.evaluate((t) => (window as unknown as W).__rw.store.getState().setPlayhead(t), ms);
async function px(page: Page, fx: number, fy: number) {
  await page.waitForTimeout(100);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(([x, y]) => (window as unknown as W).__previewPixel(x, y).slice(0, 3), [fx, fy]);
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const main = (p: any) => p.tracks.find((t: any) => t.kind === 'main').clips;

test('LUTs, masks, ducking, stabilise, denoise, curves, typewriter, HEVC', async () => {
  test.setTimeout(400_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-p2b-'));
  const red = path.join(tmp, 'shaky red.mp4');
  const music = path.join(tmp, 'music.wav');
  const lut = path.join(tmp, 'invert.cube');
  // red with a jittering white square (something for the stabiliser to track) and a voice-like tone
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-vf', "drawbox=x='600+10*sin(t*40)':y='300+10*cos(t*37)':w=80:h=80:color=white:t=fill", '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', red]);
  ff(['-f', 'lavfi', '-i', 'sine=f=880:d=6', music]);
  // a 2x2x2 LUT that inverts colours
  fs.writeFileSync(lut, ['LUT_3D_SIZE 2', ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${1 - r} ${1 - g} ${1 - b}`)))].join('\n'));

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, REELWRIGHT_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const open = (files: string[]) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as never; }, files);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await open([red, music]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await seek(page, 0);
  await page.getByTestId('tab-audio').click();
  await page.locator('.audio-row', { hasText: 'music.wav' }).getByTitle('Add at playhead').click();

  // auto-duck the music under the red clip's tone
  await page.getByTestId('auto-duck').click();
  await expect(page.getByText(/Ducked under voice/)).toBeVisible();
  const vol = (await st(page)).tracks.find((t: any) => t.kind === 'audio').clips[0].keyframes.volume;
  expect(vol.some((k: any) => k.v < 0.3)).toBe(true);
  expect(vol[vol.length - 1].v).toBe(1); // back up after the voice ends at 4s

  // LUT: invert red -> cyan
  await page.locator('[data-testid="track-main"] [data-testid="clip"]').first().click();
  await page.getByTestId('insp-tab-color').click();
  await open([lut]);
  await page.getByRole('button', { name: 'Import .cube' }).click();
  await expect(page.getByText('Imported LUT "invert"')).toBeVisible();
  await seek(page, 2000);
  expect(near(await px(page, 0.2, 0.5), [0, 255, 255], 30)).toBe(true);

  // circle mask: corners go to the black background, centre stays
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('mask-circle').click();
  expect(near(await px(page, 0.03, 0.05), [0, 0, 0], 10)).toBe(true);
  expect(near(await px(page, 0.35, 0.5), [0, 255, 255], 30)).toBe(true);

  // stabilise and denoise make processed copies
  await page.getByTestId('stabilize').check();
  await page.getByTestId('insp-tab-audio').click();
  await page.getByTestId('denoise').check();
  await expect.poll(async () => {
    const a = (await st(page)).assets.find((x: any) => x.name === 'shaky red.mp4');
    return [!!a.variants?.stabilized, !!a.variants?.denoised];
  }, { timeout: 120_000 }).toEqual([true, true]);

  // speed curve: duration changes, the clip plays silent
  const before = main(await st(page))[0].durationMs;
  await page.getByTestId('insp-tab-speed').click();
  await page.getByTestId('speed-curve').click();
  const after = main(await st(page))[0];
  expect(after.speed.curve.name).toBe('Montage');
  expect(after.durationMs).not.toBe(before);

  // typewriter title
  await seek(page, 0);
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Title').click();
  await page.getByTestId('insp-tab-anim').click();
  await page.getByTestId('anim-in-typewriter').click();
  expect((await st(page)).tracks.find((t: any) => t.kind === 'text').clips[0].anim.in.type).toBe('typewriter');

  // HEVC export (software here; hardware encoders are used when the machine has one)
  const out = path.join(tmp, 'hevc.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  const dlg = page.getByRole('dialog', { name: 'Export' });
  await dlg.getByRole('button', { name: '480p' }).click();
  await dlg.getByRole('button', { name: 'HEVC (H.265)' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 240_000 });
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', out]).toString());
  const v = info.streams.find((s: any) => s.codec_type === 'video');
  expect(v.codec_name).toBe('hevc');
  expect(v.codec_tag_string).toBe('hvc1');
  expect(v.height).toBe(480);
  await page.screenshot({ path: path.join(root, 'test-results', 'shots', 'p2b.png') });
  await app.close();
});
