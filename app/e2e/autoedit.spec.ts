// AI tab: auto-edit a talking video. Captions come from a recorded transcript (KEEPFRAME_ASR_FIXTURE) full of
// fillers, a stutter, a restart and an abandoned sentence; the edit must cut them, stay in sync and undo cleanly.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState().project);
const said = (p: any) => p.tracks.find((t: any) => t.captions).clips.map((c: any) => c.text.content).join(' ');
const length = (p: any) => Math.max(...p.tracks.flatMap((t: any) => t.clips.map((c: any) => c.startMs + c.durationMs)));

test('auto-edit: makes captions, cuts fillers, repeats and silences, adds punch-ins, undo restores', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-ae-'));
  const talk = path.join(tmp, 'talk.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=10', '-f', 'lavfi', '-i', 'sine=f=220:d=10', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'autoedit.jsonl') },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, talk);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  const before = await st(page);

  await page.getByTestId('tab-ai').click();
  // captions and auto-edit are ticked by default
  await expect(page.getByTestId('ai-task-captions')).toBeChecked();
  await expect(page.getByTestId('ai-task-autoedit')).toBeChecked();
  await page.getByTestId('ai-run').click();
  // nothing changes until the cuts are reviewed and applied
  await expect(page.getByTestId('ae-plan')).toBeVisible({ timeout: 30_000 });
  expect(length(await st(page))).toBe(length(before));
  const summary = page.getByTestId('ae-summary');
  const all = await summary.textContent();
  // untick the filler: one cut fewer; tick it again
  const filler = page.locator('[data-testid="ae-item"][data-kind="filler"]');
  await expect(filler).toHaveCount(1);
  await filler.getByTestId('ae-item-check').uncheck();
  await expect(summary).not.toHaveText(all!);
  await filler.getByTestId('ae-item-check').check();
  await expect(summary).toHaveText(all!);
  // play a cut: the playhead goes just before it and plays
  await filler.getByTestId('ae-item-play').click();
  await expect.poll(async () => page.evaluate(() => (window as unknown as W).__rw.store.getState().playing)).toBe(true);
  await page.getByTestId('ae-apply').click();
  await expect(page.getByTestId('ae-report')).toBeVisible();
  await expect(page.getByTestId('ae-plan')).toHaveCount(0);
  await expect(page.getByTestId('ai-status-captions')).toContainText('Captions made');
  await expect(page.getByTestId('ai-status-autoedit')).toContainText('shorter');
  const after = await st(page);
  expect(said(after)).toBe('so today I want to show you the new editor It is fast and free');
  expect(length(after)).toBeLessThan(length(before) - 3000);
  await expect(page.getByTestId('ae-report')).toContainText('1 filler sound removed');
  // the second sentence is punched in
  expect(after.tracks.find((t: any) => t.kind === 'main').clips.some((c: any) => c.keyframes?.scale?.some((k: any) => k.v > 1.05))).toBe(true);

  // one undo puts the cut back (captions stay: they were made first, as their own step)
  await page.keyboard.press('Control+z');
  const undone = await st(page);
  expect(length(undone)).toBe(length(before));
  expect(said(undone)).toContain('So today I want so today I want');
  expect(errors).toEqual([]);
  await app.close();
});

test('auto-edit: laughter is kept out of the captions and its pause is protected', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-ae2-'));
  const talk = path.join(tmp, 'joke.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=10', '-f', 'lavfi', '-i', 'sine=f=220:d=10', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk]);
  const app = await electron.launch({
    args: [root, '--no-sandbox'], cwd: root,
    env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data'), KEEPFRAME_ASR_FIXTURE: path.join(root, 'tests', 'fixtures', 'joke.whisper.json') },
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, talk);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();

  await page.getByTestId('tab-ai').click();
  await page.getByTestId('ae-pacing').selectOption('beats');
  await page.getByTestId('ai-run').click();
  await expect(page.getByTestId('ae-plan')).toBeVisible({ timeout: 30_000 });
  const p = await st(page);
  expect(said(p)).not.toMatch(/laugh/i);
  expect(p.soundEvents).toHaveLength(1);
  // keep beats: the 1.4 s laughter is listed as kept, the 1.6 s plain silence as a cut
  await expect(page.locator('[data-testid="ae-item"][data-kind="beat"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="ae-item"][data-kind="beat"]')).toContainText('laughter');
  await expect(page.locator('[data-testid="ae-item"][data-kind="pause"]')).toHaveCount(1);
  // natural: the beat after the question is kept, the laughter is trimmed to a one-second beat
  await page.getByTestId('ae-pacing').selectOption('natural');
  await expect(page.locator('[data-testid="ae-item"][data-kind="beat"]')).toContainText('question');
  await expect(page.locator('[data-testid="ae-item"][data-kind="pause"]').first()).toContainText('laughter');
  await page.getByTestId('ae-apply').click();
  await expect(page.getByTestId('ae-report')).toContainText('1 pause for effect kept');
  const q = await st(page);
  const w = q.tracks.find((t: any) => t.captions).clips.flatMap((c: any) => c.caption.words.map((x: any) => ({ ...x, s: c.startMs + x.t0, e: c.startMs + x.t1 })));
  const gap = (word: string) => { const i = w.findIndex((x: any) => x.text === word); return Math.round(w[i + 1].s - w[i].e); };
  expect(gap('secret?')).toBe(950);
  expect(gap('Nothing.')).toBe(1000);
  expect(errors).toEqual([]);
  await app.close();
});
