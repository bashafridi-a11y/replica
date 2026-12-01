// AI tab: montage to music. A generated 120 BPM song (a click every 0.5 s, from 0.25 s), a video and a photo;
// the cuts must land on the clicks, the music must sit under it, and one undo must restore the timeline.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

test('montage: cuts on the beat, music underneath, one undo', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-mt-'));
  const video = path.join(tmp, 'clip.mp4');
  const still = path.join(tmp, 'photo.png');
  const song = path.join(tmp, 'song.wav');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=10', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x804020:s=800x1000', '-frames:v', '1', still]);
  // a decaying click every 0.5 s starting at 0.25 s, over quiet noise
  ff(['-f', 'lavfi', '-i', "aevalsrc='0.9*sin(2*PI*90*t)*exp(-25*mod(t-0.25+10,0.5))*gte(t,0.25)+0.02*random(0)':s=44100:d=12", song]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [video, still, song]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  // wait for the song's waveform
  await expect.poll(async () => (await st(page)).assets.find((a: any) => a.kind === 'audio')?.waveformPath ?? null, { timeout: 30_000 }).not.toBeNull();
  const before = await st(page);

  await page.getByTestId('tab-ai').click();
  await page.getByTestId('ai-task-captions').uncheck();
  await page.getByTestId('ai-task-autoedit').uncheck();
  await page.getByTestId('ai-task-montage').check();
  await page.getByTestId('mt-pace').selectOption('fast');
  await page.getByTestId('ai-run').click();
  await expect(page.getByTestId('ai-status-montage')).toContainText('120 BPM', { timeout: 30_000 });

  const p = await st(page);
  const main = p.tracks.find((t: any) => t.kind === 'main').clips;
  expect(main.length).toBeGreaterThan(10);
  for (const c of main.slice(1)) {
    const off = (((c.startMs - 250) % 500) + 500) % 500;
    expect(Math.min(off, 500 - off)).toBeLessThanOrEqual(40); // on a click
  }
  expect(new Set(main.map((c: any) => c.assetId)).size).toBe(2); // video and photo take turns
  const tune = p.tracks.find((t: any) => t.kind === 'audio' && t.clips.length).clips[0];
  expect(tune.assetId).toBe(p.assets.find((a: any) => a.kind === 'audio').id);
  expect(tune.durationMs).toBe(main[main.length - 1].startMs + main[main.length - 1].durationMs);

  await page.keyboard.press('Control+z');
  expect((await st(page)).tracks.find((t: any) => t.kind === 'main').clips.length).toBe(before.tracks.find((t: any) => t.kind === 'main').clips.length);
  expect(errors).toEqual([]);
  await app.close();
});
