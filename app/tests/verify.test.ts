import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Writable } from 'stream';
import { beforeAll, describe, expect, it } from 'vitest';
import { measureLoudness, normalizeLoudness, StallError, verifyExport, withTimeout, writeWithTimeout } from '../electron/verify';

const OUT = path.join(__dirname, '.out', 'verify');
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const f = (n: string) => path.join(OUT, n);

beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('good.mp4')]);
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('black.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f('silent.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('noaudio.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=440:d=6', '-af', 'volume=-24dB', f('quiet.wav')]);
});

const ok = { format: 'mp4' as const, durationMs: 4000, width: 320, height: 180, picture: true, sound: true };

describe('export verification', () => {
  it('passes a good file', async () => {
    expect(await verifyExport(f('good.mp4'), ok)).toBeNull();
  });
  it('catches black, silent, missing audio, wrong length and wrong size', async () => {
    expect(await verifyExport(f('black.mp4'), ok)).toMatch(/black/);
    expect(await verifyExport(f('black.mp4'), { ...ok, picture: false })).toBeNull(); // a black timeline may export black
    expect(await verifyExport(f('silent.mp4'), ok)).toMatch(/silent/);
    expect(await verifyExport(f('silent.mp4'), { ...ok, sound: false })).toBeNull();
    expect(await verifyExport(f('noaudio.mp4'), ok)).toMatch(/no sound track/);
    expect(await verifyExport(f('good.mp4'), { ...ok, durationMs: 9000 })).toMatch(/4\.0s long, expected 9\.0s/);
    expect(await verifyExport(f('good.mp4'), { ...ok, width: 640, height: 360 })).toMatch(/320×180/);
    expect(await verifyExport(f('missing.mp4'), ok)).toMatch(/could not be read/);
  });
});

describe('watchdog', () => {
  it('a write that never drains is reported as stalled', async () => {
    const stuck = new Writable({ highWaterMark: 4, write: () => { /* never calls back */ } });
    await expect(writeWithTimeout(stuck, Buffer.alloc(64), 200, 'The video encoder')).rejects.toBeInstanceOf(StallError);
    await expect(withTimeout(new Promise(() => {}), 100, 'Reading x')).rejects.toThrow(/Reading x stopped responding/);
    await expect(withTimeout(Promise.resolve(7), 100, 'x')).resolves.toBe(7);
  });
});

describe('loudness', () => {
  it('normalises to -14 LUFS for social and -16 for podcasts, under the true-peak cap', async () => {
    const before = await measureLoudness(f('quiet.wav'));
    expect(before!.lufs).toBeLessThan(-30);
    for (const [target, name] of [[-14, 'social.wav'], [-16, 'podcast.wav']] as const) {
      await normalizeLoudness(f('quiet.wav'), f(name), target);
      const after = await measureLoudness(f(name));
      expect(Math.abs(after!.lufs - target)).toBeLessThan(1);
      expect(after!.peak).toBeLessThan(-1);
    }
  });
});
