// The fixes from replica/fixes.md: verified exports with loudness targets, caption fonts for every script,
// preview quality, project packages, and edit by transcript.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any }; textInk(s: string): Promise<{ ink: number; ready: boolean; fonts: string[] }> } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const dur = (p: any) => Math.max(...p.tracks.flatMap((t: any) => t.clips.map((c: any) => c.startMs + c.durationMs)));

test('fixes: transcript editing, scripts, loudness, preview quality, packages', async () => {
  test.setTimeout(300_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-fix-'));
  const speech = path.join(tmp, 'speech.wav');
  const talk = path.join(tmp, 'talk.mp4');
  execFileSync('espeak-ng', ['-a', '40', '-w', speech, 'Hello world, this is a test. Captions work offline.']); // deliberately quiet
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-i', speech, '-af', 'apad', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, REELWRIGHT_DATA: path.join(tmp, 'data'), REELWRIGHT_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'pocketsphinx.jsonl') },
  });
  const page = await app.firstWindow();
  const open = (files: string[]) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as never; }, files);
  const save = (file: string) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, file);

  await page.getByTestId('new-project').waitFor();
  // ---- fonts: accents add ink, and each script pulls in its bundled Noto font
  const plain = await page.evaluate(() => (window as unknown as W).__rw.textInk('cafe naive Sao Paulo'));
  const accented = await page.evaluate(() => (window as unknown as W).__rw.textInk('café naïve São Paulo'));
  expect(accented.ink).toBeGreaterThan(plain.ink);
  const scripts: [string, string][] = [
    ['Đà Nẵng · Ångström · Łódź', 'Inter'], ['مرحبا بالعالم', 'Noto Sans Arabic'], ['שלום עולם', 'Noto Sans Hebrew'],
    ['नमस्ते दुनिया', 'Noto Sans Devanagari'], ['สวัสดีชาวโลก', 'Noto Sans Thai'], ['こんにちは世界', 'Noto Sans JP'],
    ['안녕하세요', 'Noto Sans KR'],
  ];
  for (const [text, font] of scripts) {
    const r = await page.evaluate((t) => (window as unknown as W).__rw.textInk(t), text);
    expect(r.ready, text).toBe(true);
    expect(r.ink, text).toBeGreaterThan(200);
    expect(r.fonts, text).toContain(font);
  }

  // ---- project with captions
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await open([talk]);
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await page.getByTestId('tab-captions').click();
  await page.getByTestId('caption-generate').click();
  await expect(page.getByText(/Added 2 captions/)).toBeVisible();

  // ---- edit by transcript: delete "this is a", then remove the long pause
  await page.getByTestId('view-transcript').click();
  await expect(page.getByTestId('transcript')).toContainText('hello world this is a test captions work offline');
  const words = page.getByTestId('t-word');
  const d0 = dur(await st(page));
  await words.nth(2).click();
  await words.nth(4).click({ modifiers: ['Shift'] });
  await page.getByTestId('transcript-delete').click();
  await expect(page.getByTestId('transcript')).toContainText('hello world test captions work offline');
  const d1 = dur(await st(page));
  expect(d0 - d1).toBe(450); // "this is a" = 1300..1750, and "test" starts at 1750
  await page.getByTestId('remove-pauses').click();
  await expect(page.getByText(/Removed pauses/)).toBeVisible();
  const d2 = dur(await st(page));
  expect(d1 - d2).toBeGreaterThan(900);
  const main = (await st(page)).tracks.find((t: any) => t.kind === 'main').clips;
  expect(main.length).toBe(3);
  // captions still line up with the picture: "captions" starts where the main clip that contains source 3.5s says it should
  const p = await st(page);
  const cap = p.tracks.find((t: any) => t.captions).clips.find((c: any) => c.text.content.startsWith('captions'));
  const holder = main.find((c: any) => c.inMs <= 3500 && c.inMs + c.durationMs > 3500);
  expect(cap.startMs).toBe(holder.startMs + (3500 - holder.inMs));

  // ---- preview quality
  const full = await page.evaluate(() => (document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement).width);
  await page.getByTestId('preview-quality').selectOption('quarter');
  await expect.poll(() => page.evaluate(() => (document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement).width)).toBeLessThanOrEqual(Math.ceil(full / 4) + 1);

  // ---- export for social: verified, and normalised to -14 LUFS though the voice was recorded quietly
  const out = path.join(tmp, 'social.mp4');
  await save(out);
  await page.getByTestId('export').click();
  await expect(page.getByTestId('export-promise')).toContainText('free, forever');
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Social (−14 LUFS)' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128', '-f', 'null', '-']);
  const lufs = Number([...r.stderr.toString().matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()![1]);
  expect(Math.abs(lufs - -14)).toBeLessThan(1.5);

  // ---- package, then open it as a new project
  await page.getByTestId('back').click();
  const pkg = path.join(tmp, 'trip.reelpack');
  await save(pkg);
  await page.getByTestId('project-card').first().hover();
  await page.getByTestId('package-project').first().click();
  await expect(page.getByText(/Packaged to/)).toBeVisible({ timeout: 60_000 });
  expect(fs.statSync(pkg).size).toBeGreaterThan(fs.statSync(talk).size);
  await open([pkg]);
  await page.getByTestId('open-package').click();
  await expect(page.locator('[data-testid="track-main"] [data-testid="clip"]')).toHaveCount(3, { timeout: 30_000 });
  const imported = await st(page);
  expect(imported.name).toMatch(/\(imported\)$/);
  expect(imported.assets[0].path).toContain(path.join('data', imported.id, 'media'));
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 }); // filmstrips remade
  await page.screenshot({ path: path.join(root, 'test-results', 'shots', 'fixes-transcript.png') });
  await app.close();
});
