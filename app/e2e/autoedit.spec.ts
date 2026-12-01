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
  await page.getByTestId('auto-edit').click();
  await expect(page.getByTestId('ae-report')).toBeVisible({ timeout: 30_000 });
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
