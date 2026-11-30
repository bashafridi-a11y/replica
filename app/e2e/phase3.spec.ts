// Phase 3: captions (recorded engine output), caption styles/edits/SRT, text to speech, stickers,
// background removal (MediaPipe) with preview/export parity, auto reframe, GIF + audio export, templates.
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
function exportPx(file: string, n: number, fx: number, fy: number, w: number, h: number) {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),format=rgb24,crop=1:1:${Math.floor(fx * w)}:${Math.floor(fy * h)}`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
  return [buf[0], buf[1], buf[2]];
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test('captions, voice-over, stickers, background removal, reframe, GIF/audio, templates', async () => {
  test.setTimeout(420_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-p3-'));
  const speech = path.join(tmp, 'speech.wav');
  const talk = path.join(tmp, 'talk.mp4');
  const photo1 = path.join(tmp, 'p1.png');
  const photo2 = path.join(tmp, 'p2.png');
  execFileSync('espeak-ng', ['-w', speech, 'Hello world, this is a test. Captions work offline.']);
  ff(['-f', 'lavfi', '-i', 'color=c=0x2060c0:s=1280x720:r=30:d=6', '-i', speech, '-af', 'apad', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  ff(['-f', 'lavfi', '-i', 'color=c=orange:s=1200x900', '-frames:v', '1', photo1]);
  ff(['-f', 'lavfi', '-i', 'color=c=purple:s=900x1200', '-frames:v', '1', photo2]);

  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, REELWRIGHT_DATA: path.join(tmp, 'data'), REELWRIGHT_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'pocketsphinx.jsonl') },
  });
  const page = await app.firstWindow();
  const open = (files: string[]) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as never; }, files);
  const save = (file: string) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, file);

  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-9:16').click();
  await page.getByTestId('create-project').click();
  await open([talk]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();

  // ---- captions from the (recorded) engine
  await page.getByTestId('tab-captions').click();
  await expect(page.getByTestId('caption-engine')).toHaveValue('fixture');
  await page.getByTestId('caption-generate').click();
  await expect(page.getByText(/Added 2 captions/)).toBeVisible();
  await expect(page.getByTestId('caption-text')).toHaveCount(2);
  await expect(page.getByTestId('caption-text').first()).toHaveValue('hello world this is a test'); // a 150ms pause doesn't break a line
  const capTrack = (p: any) => p.tracks.find((t: any) => t.captions);
  // fixture: "hello world" (0.3-1.15s), pause, "this is a test" (1.3-2.2s), pause, "captions work offline" (3.5-4.9s)
  const caps = capTrack(await st(page)).clips.map((c: any) => [c.startMs, c.text.content]);
  expect(caps).toEqual([[300, 'hello world this is a test'], [3500, 'captions work offline']]);
  expect(caps.map((c: any) => c[1]).join(' ')).toBe('hello world this is a test captions work offline');
  // the caption is drawn: white text pixels near its position at 0.5s (canvas 1080x1920, classic y = +0.36h)
  await seek(page, 500);
  let white = 0;
  for (let fx = 0.3; fx <= 0.7; fx += 0.01) {
    const c = await px(page, fx, 0.5 + 0.36);
    if (c[0] > 200 && c[1] > 200 && c[2] > 200) white++;
  }
  expect(white).toBeGreaterThan(3);

  // karaoke style lights the current word; edit a line; split; merge
  await page.getByTestId('caption-style-karaoke').click();
  expect(capTrack(await st(page)).clips.every((c: any) => c.text.highlight)).toBe(true);
  await page.getByTestId('caption-text').first().fill('Hello world!');
  expect(capTrack(await st(page)).clips[0].text.content).toBe('Hello world!');
  const before = capTrack(await st(page)).clips.length;
  await page.locator('.cap-row').nth(1).getByTitle('Split this line').click();
  expect(capTrack(await st(page)).clips.length).toBe(before + 1);
  await page.locator('.cap-row').nth(1).getByTitle('Merge with the next line').click();
  expect(capTrack(await st(page)).clips.length).toBe(before);

  // SRT out and back in
  const srt = path.join(tmp, 'subs.srt');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, srt);
  await page.getByTestId('srt-export').click();
  await expect.poll(() => fs.existsSync(srt)).toBe(true);
  const text = fs.readFileSync(srt, 'utf8');
  expect(text).toContain('Hello world!');
  expect(text).toMatch(/00:00:00,\d{3} --> 00:00:0\d,\d{3}/);
  const srt2 = path.join(tmp, 'other.srt');
  fs.writeFileSync(srt2, '1\n00:00:00,500 --> 00:00:02,000\nFirst line\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line\n');
  await open([srt2]);
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('srt-import').click();
  await expect(page.getByText('Imported 2 captions')).toBeVisible();
  expect(capTrack(await st(page)).clips.map((c: any) => [c.startMs, c.durationMs, c.text.content])).toEqual([[500, 1500, 'First line'], [2500, 1500, 'Second line']]);

  // ---- text to speech (espeak-ng on Linux)
  await seek(page, 0);
  await page.getByTestId('tab-text').click();
  await page.getByTestId('text-preset-Default').click();
  await page.getByTestId('text-content').fill('Welcome to the show');
  await page.getByTestId('tts-make').click();
  await expect(page.getByText('Voice-over added on an audio track')).toBeVisible({ timeout: 30_000 });
  const voice = (await st(page)).assets.find((a: any) => a.name.startsWith('Voice · Welcome'));
  expect(voice.kind).toBe('audio');
  expect(voice.durationMs).toBeGreaterThan(800);

  // ---- sticker
  await page.getByTestId('tab-stickers').click();
  await page.getByTestId('sticker-star').click();
  await expect.poll(async () => (await st(page)).assets.some((a: any) => a.name === 'Sticker · Star')).toBe(true);

  // ---- background removal: no person in this clip, so it is cut out completely
  const mainClip = (await st(page)).tracks.find((t: any) => t.kind === 'main').clips[0];
  await page.evaluate((id) => (window as unknown as W).__rw.store.getState().select([id]), mainClip.id);
  await page.getByTestId('insp-tab-video').click();
  await seek(page, 4500); // after the captions and the title
  const beforeCut = await px(page, 0.5, 0.5);
  expect(near(beforeCut, [32, 96, 192], 25)).toBe(true);
  await page.getByTestId('remove-bg').click(); // stays unticked until the cut-out is ready
  await expect.poll(async () => !!(await st(page)).assets.find((a: any) => a.name === 'talk.mp4').variants?.matte, { timeout: 120_000 }).toBe(true);
  await expect.poll(async () => (await st(page)).tracks.find((t: any) => t.kind === 'main').clips[0].removeBg, { timeout: 10_000 }).toBe(true);
  const cut = await px(page, 0.5, 0.5);
  expect(near(cut, [0, 0, 0], 12)).toBe(true); // background colour of the canvas shows through

  // ---- auto reframe: finds no person, says so, changes nothing
  await page.getByTestId('auto-reframe').click();
  await expect(page.getByText(/No person found/)).toBeVisible();

  // ---- GIF and audio-only exports; parity of the cut-out in the GIF frames is checked via MP4
  const mp4 = path.join(tmp, 'p3.mp4');
  await save(mp4);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const n = Math.round((4500 * 30) / 1000);
  const e = exportPx(mp4, n, 0.5, 0.5, 480, 854);
  expect(near(e, cut, 12)).toBe(true);

  const gif = path.join(tmp, 'p3.gif');
  await save(gif);
  await page.getByTestId('export').click();
  await page.getByTestId('export-preset').selectOption('gif');
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const gi = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-count_frames', gif]).toString()).streams[0];
  expect(gi.codec_name).toBe('gif');
  expect(Number(gi.nb_read_frames)).toBeGreaterThan(50);

  const m4a = path.join(tmp, 'p3.m4a');
  await save(m4a);
  await page.getByTestId('export').click();
  await page.getByTestId('export-preset').selectOption('podcast');
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const ai = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', m4a]).toString());
  expect(ai.streams.map((s: any) => s.codec_type)).toEqual(['audio']);
  expect(Math.abs(Number(ai.format.duration) - 6)).toBeLessThan(0.3);
  await page.screenshot({ path: path.join(root, 'test-results', 'shots', 'p3-editor.png') });

  // ---- templates: save this edit, then build a new project from a built-in one
  await page.getByTestId('save-template').click();
  await page.locator('#tpl-name').fill('My talking head');
  await page.getByTestId('save-template-confirm').click();
  await expect(page.getByText('Saved template "My talking head"')).toBeVisible();
  await page.getByTestId('back').click();
  await page.getByTestId('nav-templates').click();
  await expect(page.getByTestId('template-card')).toHaveCount(5);
  await expect(page.getByTestId('template-card').first()).toContainText('My talking head');
  await expect(page.getByTestId('template-card').first()).toContainText('1 clip'); // the sticker stays in the template, only the video is a slot
  await page.screenshot({ path: path.join(root, 'test-results', 'shots', 'p3-templates.png') });
  await open([photo1, photo2]);
  await page.getByTestId('template-card').filter({ hasText: 'Photo slideshow' }).getByTestId('template-use').click();
  await expect(page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(5, { timeout: 30_000 });
  const tp = await st(page);
  expect(tp.canvas).toMatchObject({ width: 1080, height: 1080 });
  expect(tp.tracks.find((t: any) => t.kind === 'main').clips.filter((c: any) => c.transition).length).toBe(4);
  await app.close();
});
