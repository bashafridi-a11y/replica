// Multicam: three "cameras" that recorded the same claps but started at different times are lined up by sound,
// and pressing 1–3 while playing cuts between them.
import { _electron as electron, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[]; __previewReady(): boolean };
const st = (page: Page) => page.evaluate(() => (window as unknown as W).__rw.store.getState());
const pix = async (page: Page) => {
  await page.waitForTimeout(250);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__previewReady()), { timeout: 15_000 }).toBe(true);
  return page.evaluate(() => (window as unknown as W).__previewPixel(0.5, 0.5).slice(0, 3));
};

test('line up three angles by sound and cut between them', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-mc-'));
  // one "event": irregular claps over 20 s
  const claps = [0.8, 1.9, 2.4, 4.1, 5.0, 6.7, 7.1, 9.3, 10.2, 11.8, 12.5, 14.6, 15.1, 16.9, 18.2, 19.0];
  const scene = path.join(tmp, 'scene.wav');
  const expr = claps.map((c) => `between(t,${c},${c + 0.06})*sin(2*PI*900*t)*exp(-(t-${c})*40)`).join('+');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.9*(${expr})+0.01*random(0)':s=48000:d=20`, scene]);
  // each camera: a solid colour, recording from `from` seconds for `len` seconds, at its own level
  const cam = (name: string, color: string, from: number, len: number, vol: number) => {
    const f = path.join(tmp, name);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=25:d=${len}`, '-ss', String(from), '-t', String(len), '-i', scene,
      '-af', `volume=${vol}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f]);
    return f;
  };
  const wide = cam('wide.mp4', 'red', 0, 18, 1);
  const close = cam('close.mp4', 'lime', 3, 14, 0.4); // started 3 s later
  const side = cam('side.mp4', 'blue', 6.5, 12, 1.8); // started 6.5 s later

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [wide, close, side]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });

  // right-click the wide shot: Create multicam…, tick the other two
  await page.getByTestId('asset').filter({ hasText: 'wide.mp4' }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Create multicam…' }).click();
  const boxes = page.getByTestId('mc-angle');
  for (let i = 0; i < 3; i++) if (!(await boxes.nth(i).isChecked())) await boxes.nth(i).check();
  await page.getByTestId('mc-create').click();
  await expect(page.getByRole('dialog', { name: 'Create multicam' })).toHaveCount(0, { timeout: 30_000 });

  const p = (await st(page)).project;
  const mc = p.tracks.find((t: any) => t.kind === 'main').clips[0];
  expect(mc.multicam).toEqual({ angle: 0, audio: 0 });
  const inner = p.timelines.find((t: any) => t.id === mc.compound.timelineId);
  const starts = inner.angles.map((id: string) => inner.tracks.find((t: any) => t.id === id).clips[0].startMs);
  // lined up to within a frame or so
  expect(Math.abs(starts[0] - 0)).toBeLessThan(50);
  expect(Math.abs(starts[1] - 3000)).toBeLessThan(50);
  expect(Math.abs(starts[2] - 6500)).toBeLessThan(50);

  // cut between angles with the number keys at the playhead
  const at = async (ms: number) => { await page.evaluate((x) => (window as unknown as W).__rw.store.getState().setPlayhead(x), ms); return pix(page); };
  expect((await at(1000))[0]).toBeGreaterThan(200); // red: wide
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(7000));
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('2');
  await page.evaluate(() => (window as unknown as W).__rw.store.getState().setPlayhead(11000));
  await page.keyboard.press('3');
  const pieces = (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.map((c: any) => [c.startMs, c.multicam.angle]);
  expect(pieces).toEqual([[0, 0], [7000, 1], [11000, 2]]);
  const g = await at(8000);
  expect(g[1]).toBeGreaterThan(200); // lime: close
  expect(g[0]).toBeLessThan(80);
  const b = await at(12000);
  expect(b[2]).toBeGreaterThan(200); // blue: side

  // the sound keeps coming from angle 1 (wide): its clip plays sound only, behind the shown angle
  expect((await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.every((c: any) => c.multicam.audio === 0)).toBe(true);
  // the angle buttons in the inspector show the piece's angle, and one undo removes the last cut
  await page.evaluate(() => { const s = (window as unknown as W).__rw.store.getState(); s.select([s.project.tracks.find((t: any) => t.kind === 'main').clips[2].id]); });
  await page.getByTestId('insp-tab-video').click();
  await expect(page.getByTestId('angle-3')).toHaveClass(/primary/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await st(page)).project.tracks.find((t: any) => t.kind === 'main').clips.length).toBe(2);
  expect(errors).toEqual([]);
  await app.close();
});
