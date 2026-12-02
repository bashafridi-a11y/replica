// Files like the ones newer iPhones make, found testing with real footage (BUG-9, BUG-10, BUG-11):
//  - spatial audio (APAC), which ffmpeg can't decode, stored as the first audio track before a normal AAC one,
//  - spatial audio as the only audio track,
//  - H.264 in 4:4:4 (screen recordings, some exports), which the browser can't play.
// The spatial track is imitated by relabelling an AAC track so ffmpeg reports "unknown", as it does for APAC.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
type W = { __rw: { store: { getState(): any } } };

/** Relabel the first audio track of a .mov as an undecodable codec (tag 'apac', unknown object type). */
function makeFirstAudioUndecodable(file: string) {
  const b = fs.readFileSync(file);
  const i = b.indexOf('mp4a');
  b.write('apac', i, 'latin1');
  const e = b.indexOf('esds', i);
  let k = b.indexOf(0x04, e + 8) + 1; // DecoderConfigDescriptor, then its length
  while (b[k] & 0x80) k++;
  b[k + 1] = 0xfe; // objectTypeIndication: nothing ffmpeg knows
  fs.writeFileSync(file, b);
}
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

test('iPhone-style files: spatial audio and 4:4:4 video import, play and export with sound', async () => {
  test.setTimeout(240_000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-iph-'));
  const first = path.join(tmp, 'spatial-first.mov');
  ff(['-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=25:d=3', '-f', 'lavfi', '-i', 'sine=f=300:d=3', '-f', 'lavfi', '-i', 'sine=f=600:d=3',
    '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac:a:0', '4', '-shortest', first]);
  makeFirstAudioUndecodable(first);
  const only = path.join(tmp, 'spatial-only.mov');
  ff(['-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=25:d=2', '-f', 'lavfi', '-i', 'sine=f=300:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '4', '-shortest', only]);
  makeFirstAudioUndecodable(only);
  const h444 = path.join(tmp, 'screen444.mp4');
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', h444]);

  const app = await electron.launch({ args: [root, '--no-sandbox'], cwd: root, env: { ...process.env, KEEPFRAME_DATA: path.join(tmp, 'data') } });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: x })) as never; }, [first, only, h444]);
  await page.getByTestId('new-project').click();
  await page.getByTestId('aspect-16:9').click();
  await page.getByTestId('create-project').click();
  await page.getByTestId('import').click();
  await expect(page.getByTestId('asset')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('.asset .spinner')).toHaveCount(0, { timeout: 90_000 });
  const assets = await page.evaluate(() => (window as unknown as W).__rw.store.getState().project.assets);
  const by = (n: string) => assets.find((a: any) => a.name === n);
  // the decodable track is chosen; a file with only spatial audio counts as silent; all three get a working copy
  expect(by('spatial-first.mov')).toMatchObject({ hasAudio: true, audioStream: 1, audioTracks: 2, status: 'ok' });
  expect(by('spatial-only.mov')).toMatchObject({ hasAudio: false, status: 'ok' });
  expect(by('screen444.mp4')).toMatchObject({ pixFmt: 'yuv444p', status: 'ok' });
  for (const n of ['spatial-first.mov', 'spatial-only.mov', 'screen444.mp4']) expect(by(n).proxyPath, n).toBeTruthy();
  expect(by('spatial-first.mov').waveformPath).toBeTruthy();
  await expect(page.locator('.toast.error')).toHaveCount(0);

  // export the spatial-first clip: the mix reads the AAC track, so the file has sound
  await page.getByTestId('asset').filter({ hasText: 'spatial-first.mov' }).hover();
  await page.getByTestId('asset').filter({ hasText: 'spatial-first.mov' }).getByTestId('asset-add').click();
  const out = path.join(tmp, 'out.mp4');
  await app.evaluate(({ dialog }: any, f: string) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never; }, out);
  await page.getByTestId('export').click();
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: '480p' }).click();
  await page.getByTestId('export-start').click();
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 120_000 });
  const vol = execFileSync('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const err = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${out}" -map 0:a -af volumedetect -f null - 2>&1`]).toString();
  const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(vol + err)?.[1] ?? -99);
  expect(mean).toBeGreaterThan(-40);
  expect(errors).toEqual([]);
  await app.close();
});
