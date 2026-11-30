// 30-minute export: does sound stay in sync with picture to the very end? (opt-in: LONG=1)
// A 60s marker clip (white flash + 1 kHz beep every 5s) is placed 30 times, one copy at 1.5x and one at 0.75x.
// Every flash in the export is matched to its beep; the offset must stay under one frame.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { addAssets, clipFromAsset, newProject, placeClips, setSpeed, mainTrack } from '../shared/timeline';
import type { MediaAsset } from '../shared/types';

const root = path.join(__dirname, '..');
const MINUTES = Number(process.env.LONG_MINUTES || 30);
const FPS = 24;

test('long timeline keeps audio and video in sync', async () => {
  test.skip(!process.env.LONG, 'set LONG=1 to run the 30-minute sync test');
  test.setTimeout(3_600_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-long-'));
  const marker = path.join(tmp, 'marker.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', "color=c=black:s=640x360:r=30:d=60,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='lt(mod(t\\,5)\\,0.1)'",
    '-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*lt(mod(t\\,5)\\,0.1)':s=48000:d=60",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', '-c:a', 'aac', '-b:a', '128k', marker]);

  // build the project directly, then open it in the app
  const a: MediaAsset = { id: 'ast_marker', kind: 'video', path: marker, name: 'marker.mp4', durationMs: 60000, width: 640, height: 360, fps: 30, hasAudio: true, hasVideo: true, channels: 1, codec: 'h264', sizeBytes: fs.statSync(marker).size, status: 'ok', colorSpace: 'unknown' };
  let p = addAssets(newProject({ name: 'Long sync', width: 1920, height: 1080, fps: FPS }), [a]);
  p = placeClips(p, Array.from({ length: MINUTES }, () => clipFromAsset(a)), 0);
  const ids = mainTrack(p).clips.map((c) => c.id);
  p = setSpeed(p, ids[Math.floor(MINUTES / 2)], { rate: 1.5, keepPitch: true });
  p = setSpeed(p, ids[Math.floor(MINUTES / 2) + 2], { rate: 0.75, keepPitch: true });
  const data = path.join(tmp, 'data');
  fs.mkdirSync(path.join(data, p.id), { recursive: true });
  fs.writeFileSync(path.join(data, p.id, 'project.json'), JSON.stringify(p));

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, REELWRIGHT_DATA: data } });
  const page = await app.firstWindow();
  await page.getByTestId('project-card').click();
  const out = path.join(tmp, 'long.mp4');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  const dlg = page.getByRole('dialog', { name: 'Export' });
  await dlg.getByRole('button', { name: '480p' }).click();
  await dlg.getByRole('button', { name: '24', exact: true }).click();
  await dlg.getByRole('button', { name: 'Low' }).click();
  const t0 = Date.now();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 3_500_000 });
  console.log(`export of ${MINUTES} min took ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  await app.close();

  // flashes: per-frame brightness
  const frames = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', out, '-vf', 'scale=8:4,format=gray', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 30 }).stdout;
  const flashes: number[] = [];
  for (let f = 0, prev = false; f < frames.length / 32; f++) {
    let sum = 0;
    for (let i = 0; i < 32; i++) sum += frames[f * 32 + i];
    const on = sum / 32 > 128;
    if (on && !prev) flashes.push((f * 1000) / FPS);
    prev = on;
  }
  // beeps: onsets in the audio (1 kHz envelope, 1 ms resolution)
  const pcm = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', out, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 30 }).stdout;
  const beeps: number[] = [];
  let lastLoud = -1e9;
  for (let i = 0; i < pcm.length / 2; i++) {
    const v = Math.abs(pcm.readInt16LE(i * 2)) / 32768;
    if (v > 0.2) {
      if (i - lastLoud > 800) beeps.push(i / 8); // first loud sample after 100 ms of quiet
      lastLoud = i;
    }
  }
  expect(flashes.length).toBeGreaterThan(MINUTES * 11);
  const offsets = flashes.map((f) => {
    const b = beeps.reduce((best, x) => (Math.abs(x - f) < Math.abs(best - f) ? x : best), Infinity);
    return b - f;
  });
  const worst = Math.max(...offsets.map(Math.abs));
  const at = (frac: number) => offsets[Math.min(offsets.length - 1, Math.floor(offsets.length * frac))].toFixed(1);
  console.log(`flashes ${flashes.length}, beeps ${beeps.length}; offset (ms) at start ${at(0)}, 25% ${at(0.25)}, 50% ${at(0.5)}, 75% ${at(0.75)}, end ${at(0.999)}; worst ${worst.toFixed(1)}`);
  expect(worst).toBeLessThan(1000 / FPS); // under one frame, start to end
});
