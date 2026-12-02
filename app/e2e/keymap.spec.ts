// Keyboard layouts: pick Premiere Pro style in Settings and its keys work; Final Cut Pro style too.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());
const mainCount = async (page: Page) => (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.length;

test('Premiere and Final Cut keyboard layouts', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-km-'));
  const video = path.join(tmp, 'v.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video]);
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('settings').click();
  await page.getByTestId('ui-keymap').selectOption('premiere');
  await page.getByText('Show all shortcuts').click();
  await expect(page.getByTestId('shortcut-table')).toContainText('Ctrl+K');
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Done' }).click();

  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never; }, video);
  await page.getByTestId('new-project').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(1, { timeout: 60_000 });
  await page.getByTestId('asset').first().hover();
  await page.getByTestId('asset-add').first().click();
  await expect.poll(() => mainCount(page)).toBe(1);
  expect((await st(page)).keymap).toBe('premiere');

  // Ctrl+K splits at the playhead (Premiere's "add edit")
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(2000));
  await page.keyboard.press('Control+k');
  expect(await mainCount(page)).toBe(2);
  // N picks the roll tool, S toggles snapping
  await page.keyboard.press('n');
  expect((await st(page)).tool).toBe('roll');
  const snap = (await st(page)).snapping;
  await page.keyboard.press('s');
  expect((await st(page)).snapping).toBe(!snap);
  // Up/Down jump between cuts
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(500));
  await page.keyboard.press('ArrowDown');
  expect(Math.round((await st(page)).playheadMs)).toBe(2000);
  await page.keyboard.press('ArrowUp');
  expect(Math.round((await st(page)).playheadMs)).toBe(0);

  // Final Cut Pro style: T is the trim (roll) tool, Ctrl/Cmd+B blades at the playhead
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setKeymap('finalcut'));
  await page.keyboard.press('a');
  await page.keyboard.press('t');
  expect((await st(page)).tool).toBe('roll');
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(4000));
  await page.keyboard.press('Control+b');
  expect(await mainCount(page)).toBe(3);
  expect(errors).toEqual([]);
  await app.close();
});
