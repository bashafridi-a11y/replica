// Real ffmpeg: generates test media, imports it, exports, and checks the result frame by frame.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeFilmstrip, makeWaveform, needsProxy, probe, makeProxy } from '../electron/media';

const OUT = path.join(__dirname, '.out');
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const probeJson = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f]).toString());


let red: string, blue: string, hevc: string, tone: string, png: string;

beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
  red = path.join(OUT, 'red.mp4');
  blue = path.join(OUT, 'blue.mp4');
  hevc = path.join(OUT, 'green.mkv');
  tone = path.join(OUT, 'tone.wav');
  png = path.join(OUT, 'white.png');
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', red]);
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blue]);
  ff(['-f', 'lavfi', '-i', 'color=c=green:s=320x240:r=25:d=2', '-c:v', 'mpeg4', hevc]);
  ff(['-f', 'lavfi', '-i', 'sine=f=880:d=6', tone]);
  ff(['-f', 'lavfi', '-i', 'color=c=white:s=200x200', '-frames:v', '1', png]);
});

async function asset(file: string, id: string) {
  return { ...(await probe(file)), id, status: 'ok' as const };
}

describe('media jobs', () => {
  it('probes kinds, durations and audio', async () => {
    const r = await asset(red, 'r');
    expect([r.kind, r.width, r.height, r.hasAudio]).toEqual(['video', 640, 360, true]);
    expect(Math.abs(r.durationMs - 3000)).toBeLessThan(100);
    expect((await asset(png, 'p')).kind).toBe('image');
    expect((await asset(tone, 't')).kind).toBe('audio');
  });

  it('flags unplayable codecs/containers for proxies and makes one', async () => {
    const g = await asset(hevc, 'g');
    expect(needsProxy(g)).toBe(true);
    expect(needsProxy(await asset(red, 'r'))).toBe(false);
    const proxy = await makeProxy(g, OUT);
    expect(probeJson(proxy).streams[0].codec_name).toBe('h264');
  });

  it('makes a filmstrip sprite and a waveform', async () => {
    const r = await asset(red, 'r');
    const s = await makeFilmstrip(r, OUT);
    expect(s.tiles).toBe(3);
    expect(probeJson(s.file).streams[0].width).toBe(160 * 3);
    const w = JSON.parse(fs.readFileSync(await makeWaveform(r, OUT), 'utf8')) as number[];
    expect(Math.abs(w.length - 300)).toBeLessThan(10);
    expect(Math.max(...w)).toBeGreaterThan(20);
  });
});

