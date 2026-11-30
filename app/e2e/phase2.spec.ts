// Phase 2: transitions, speed, keyframes, colour, chroma key, effects, reverse, freeze, beats,
// markers, settings, and preview/export parity measured pixel by pixel.
import { _electron as electron, ElectronApplication, expect, Page, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
const shots = path.join(root, 'test-results', 'shots');
let tmp: string;
let m: Record<'red' | 'blue' | 'green' | 'beat', string>;

const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, REELWRIGHT_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}
const mockOpen = (app: ElectronApplication, files: string[]) =>
  app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: f })) as typeof dialog.showOpenDialog; }, files);
const mockSave = (app: ElectronApplication, file: string) =>
  app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog; }, file);

type W = { __rw: { store: { getState(): any } }; __previewPixel(fx: number, fy: number): number[] };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__rw.store.getState();
  return { project: s.project, playheadMs: s.playheadMs, selection: s.selection };
});
const seek = (page: Page, ms: number) => page.evaluate((t) => (window as unknown as W).__rw.store.getState().setPlayhead(t), ms);
const px = (page: Page, fx: number, fy: number) => page.evaluate(([x, y]) => (window as unknown as W).__previewPixel(x, y).slice(0, 3), [fx, fy]);
/** Wait until the preview has every layer decoded at the playhead, then read a pixel. */
async function settledPx(page: Page, fx: number, fy: number) {
  await page.waitForTimeout(100);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __previewReady(): boolean }).__previewReady()), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(50);
  return px(page, fx, fy);
}
/** RGB of frame number n of the export (selected by index, not by seek time). */
function exportPx(file: string, n: number, fx: number, fy: number, w: number, h: number): number[] {
  const x = Math.floor(fx * w);
  const y = Math.floor(fy * h);
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),format=rgb24,crop=1:1:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
  return [buf[0], buf[1], buf[2]];
}
const near = (a: number[], b: number[], tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const clipsOf = (page: Page, kind: string) => page.locator(`[data-testid="track-${kind}"] [data-testid="clip"]`);

test.beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-p2-'));
  fs.mkdirSync(shots, { recursive: true });
  m = { red: path.join(tmp, 'red.mp4'), blue: path.join(tmp, 'blue.mp4'), green: path.join(tmp, 'greenscreen.mp4'), beat: path.join(tmp, 'beat.wav') };
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', m.red]);
  // blue with a moving white bar, so "reverse" is visible
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:r=30:d=3', '-vf', "drawbox=x='t*400':y=0:w=80:h=720:color=white:t=fill", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', m.blue]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=1280x720:r=30:d=6', '-vf', 'drawbox=x=440:y=210:w=400:h=300:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', m.green]);
  ff(['-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*220*t)*exp(-25*mod(t,0.5))':s=48000:d=6", m.beat]);
});

test('phase 2 features, with preview/export parity', async () => {
  test.setTimeout(300_000);
  const { app, page } = await launch();
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await mockOpen(app, [m.red, m.blue, m.green, m.beat]);
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(3);
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 60_000 });

  // main track: red (4s), blue (3s)
  for (const i of [0, 1]) {
    await page.getByTestId('asset').nth(i).hover();
    await page.getByTestId('asset-add').nth(i).click();
  }
  await expect(clipsOf(page, 'main')).toHaveCount(2);

  // --- transition: dissolve 0.5s overlaps the clips
  await clipsOf(page, 'main').nth(0).click();
  await page.getByTestId('tab-transitions').click();
  await page.getByTestId('transition-dissolve').click();
  await expect(page.locator('.tr-chip.on')).toHaveCount(1);
  await expect(page.getByTestId('timecode')).toContainText('/ 00:06:15');
  await seek(page, 3750); // middle of the dissolve
  const mid = await settledPx(page, 0.5, 0.5);
  expect(near(mid, [128, 0, 128], 30)).toBe(true);

  // --- speed: blue at 2x is half as long
  await clipsOf(page, 'main').nth(1).click();
  await page.getByTestId('insp-tab-speed').click();
  await page.getByRole('spinbutton', { name: 'Speed', exact: true }).fill('2');
  await expect(page.getByTestId('timecode')).toContainText('/ 00:05:00');

  // --- keyframes: red scales 100% -> 50% over 2s
  await clipsOf(page, 'main').nth(0).click();
  await page.getByTestId('insp-tab-video').click();
  await seek(page, 0);
  await page.getByTestId('kf-Scale').click();
  await seek(page, 2000);
  await page.getByRole('spinbutton', { name: 'Scale', exact: true }).fill('50');
  await expect(page.getByRole('spinbutton', { name: 'Scale', exact: true })).toHaveValue('50');
  const kfs = (await state(page)).project.tracks.find((t: any) => t.kind === 'main').clips[0].keyframes.scale;
  expect(kfs.map((k: any) => [k.t, k.v])).toEqual([[0, 1], [2000, 0.5]]);
  await seek(page, 1000); // 75%: the edge at 10% of the width is outside the picture
  expect(near(await settledPx(page, 0.1, 0.5), [0, 0, 0], 20)).toBe(true);
  expect(near(await settledPx(page, 0.5, 0.5), [255, 0, 0], 30)).toBe(true);

  // --- colour: desaturate red completely
  await page.getByTestId('insp-tab-color').click();
  await page.getByRole('spinbutton', { name: 'Saturation', exact: true }).fill('-100');
  await seek(page, 500);
  const gray = await settledPx(page, 0.5, 0.5);
  expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(12);

  // --- chroma key: green screen overlay (drop it above the main track)
  await page.getByTestId('tab-text').click(); // any tab, then back to media
  await page.getByTestId('tab-media').click();
  await page.getByTestId('asset').nth(2).dragTo(page.getByTestId('ruler'), { targetPosition: { x: 14, y: 10 } });
  await expect(clipsOf(page, 'video')).toHaveCount(1);
  await clipsOf(page, 'video').first().click();
  await page.getByTestId('insp-tab-video').click();
  await page.getByTestId('chroma').check();
  await seek(page, 500);
  expect(near(await settledPx(page, 0.5, 0.5), [255, 255, 255], 25)).toBe(true); // the white box stays
  const behind = await settledPx(page, 0.45, 0.2); // green keyed out: the grey red clip shows through
  expect(behind[1]).toBeLessThan(150);
  expect(Math.max(...behind) - Math.min(...behind)).toBeLessThan(25);
  await page.screenshot({ path: path.join(shots, 'p2-chroma.png') });

  // --- effect: invert everything for 3s, then remove it
  await seek(page, 500);
  await page.getByTestId('tab-effects').click();
  await page.getByTestId('effect-invert').click();
  await expect(clipsOf(page, 'effect')).toHaveCount(1);
  expect(near(await settledPx(page, 0.5, 0.5), [77, 77, 77], 20)).toBe(true); // white inverted at the default 70% strength
  await page.keyboard.press('Delete');
  await expect(clipsOf(page, 'effect')).toHaveCount(0);

  // --- reverse: blue reversed via a processed copy
  await clipsOf(page, 'main').nth(1).click();
  await page.getByTestId('insp-tab-speed').click();
  await page.getByTestId('reverse').check();
  await expect(page.getByText('Reversing…')).toHaveCount(0, { timeout: 60_000 });
  const blueAsset = (await state(page)).project.assets.find((a: any) => a.name === 'blue.mp4');
  expect(blueAsset.variants?.reversed).toBeTruthy();
  expect((await state(page)).project.tracks.find((t: any) => t.kind === 'main').clips[1].reversed).toBe(true);

  // --- freeze frame at 1s on the red clip: a 3s still is inserted on the main track
  await seek(page, 1000);
  await clipsOf(page, 'main').nth(0).click();
  await page.getByTestId('insp-tab-video').click();
  await page.locator('[title="Freeze frame at playhead"]').click();
  await expect(clipsOf(page, 'main')).toHaveCount(4, { timeout: 20_000 });

  // --- beats on music + marker
  await page.getByTestId('tab-audio').click();
  await page.locator('.audio-row', { hasText: 'beat.wav' }).getByTitle('Add at playhead').click();
  await expect(clipsOf(page, 'audio')).toHaveCount(1);
  await page.getByTestId('detect-beats').click();
  await expect(page.getByText(/Found \d+ beats/)).toBeVisible();
  const beats = (await state(page)).project.assets.find((a: any) => a.name === 'beat.wav').beats;
  expect(beats.length).toBeGreaterThanOrEqual(8);
  expect(beats.length).toBeLessThanOrEqual(14);
  await page.keyboard.press('m');
  await expect(page.locator('.marker')).toHaveCount(1);
  await page.screenshot({ path: path.join(shots, 'p2-editor.png') });

  // --- export, then compare preview and export at the same times and places
  const { project } = await state(page);
  const out = path.join(tmp, 'p2.mp4');
  await mockSave(app, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '720p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 180_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', out]).toString());
  const v = info.streams.find((s: any) => s.codec_type === 'video');
  expect([v.width, v.height]).toEqual([1280, 720]);
  const mainClips = project.tracks.find((t: any) => t.kind === 'main').clips;
  const total = Math.max(...project.tracks.flatMap((t: any) => t.clips.map((c: any) => c.startMs + c.durationMs)));
  expect(Math.abs(Number(info.format.duration) * 1000 - total)).toBeLessThan(150);

  const lastMain = mainClips[mainClips.length - 1];
  const samples: [number, number, number][] = [
    [500, 0.5, 0.5], [500, 0.45, 0.2], [500, 0.08, 0.5], // keyed overlay over grey, scaled red
    [1500, 0.5, 0.5], [1500, 0.3, 0.8],
    [lastMain.startMs + 300, 0.5, 0.5], [lastMain.startMs + 300, 0.85, 0.3], // reversed blue
  ];
  const report: string[] = [];
  let worst = 0;
  for (const [t0, fx, fy] of samples) {
    const n = Math.round((t0 * 30) / 1000); // compare the same frame: preview at n/30 s, export frame n
    const t = (n * 1000) / 30;
    await seek(page, t);
    const p = await settledPx(page, fx, fy);
    const e = exportPx(out, n, fx, fy, 1280, 720);
    const d = Math.max(...p.map((x, i) => Math.abs(x - e[i])));
    worst = Math.max(worst, d);
    report.push(`t=${t} (${fx},${fy}) preview=${p} export=${e} diff=${d}`);
  }
  console.log(report.join('\n'));
  expect(worst).toBeLessThan(16); // 8-bit YUV 4:2:0 round trip, nothing more

  // --- settings dialog and versions from Home
  await page.getByTestId('back').click();
  await page.getByTestId('settings').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toContainText('hardware encoding');
  await page.getByRole('button', { name: 'Done' }).click();
  await app.close();
});
