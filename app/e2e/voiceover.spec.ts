// Record a voice-over with Chromium's fake microphone (a beeping test tone): it lands on an audio track at the
// playhead, saved as AAC with the project, and the preview is silent while recording.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());

test('record a voice-over', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-vo-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  const app = await electron.launch({
    args: [root, '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(1000));

  await page.getByTestId('tab-audio').click();
  await page.getByTestId('vo-open').click();
  await expect(page.getByTestId('vo-record')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('vo-record').click();
  await expect(page.getByTestId('vo-stop')).toBeVisible({ timeout: 10_000 });
  expect((await st(page)).recording).toBe(true);
  expect((await st(page)).playing).toBe(true);
  await page.waitForTimeout(2000);
  await page.getByTestId('vo-stop').click();
  await expect.poll(async () => (await st(page)).project.assets.some((a: any) => a.generated === 'voice'), { timeout: 20_000 }).toBe(true);
  const s = await st(page);
  expect(s.recording).toBe(false);
  const voice = s.project.assets.find((a: any) => a.generated === 'voice');
  expect(voice.name).toBe('Voice-over 1');
  expect(voice.path).toContain(path.join('recordings', ''));
  expect(voice.durationMs).toBeGreaterThan(1500);
  expect(voice.durationMs).toBeLessThan(4000);
  const clip = s.project.tracks.filter((t: any) => t.kind === 'audio').flatMap((t: any) => t.clips).find((c: any) => c.assetId === voice.id);
  expect(clip.startMs).toBe(1000);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', voice.path]).toString());
  expect(probe.streams[0].codec_name).toBe('aac');
  // one undo removes it
  await page.keyboard.press('Control+z');
  expect((await st(page)).project.tracks.filter((t: any) => t.kind === 'audio').flatMap((t: any) => t.clips).length).toBe(0);
  expect(errors).toEqual([]);
  await app.close();
});
