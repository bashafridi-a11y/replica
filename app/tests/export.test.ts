// Real ffmpeg: generates test media, imports it, exports, and checks the result frame by frame.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildExport } from '../shared/graph';
import { exportSize, placeMedia } from '../shared/layout';
import { addAssets, baseClip, clipFromAsset, mainTrack, newProject, placeClips, trimClip, updateClip } from '../shared/timeline';
import { Project } from '../shared/types';
import { makeFilmstrip, makeWaveform, needsProxy, probe, makeProxy } from '../electron/media';

const OUT = path.join(__dirname, '.out');
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const probeJson = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f]).toString());

/** RGB of the pixel at (x, y) of the frame at time t. */
function pixel(file: string, t: number, x: number, y: number): [number, number, number] {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [buf[0], buf[1], buf[2]];
}
const near = (a: number[], b: number[], tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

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

describe('export', () => {
  it('renders main track, overlay, image, text and mixed audio frame-accurately', async () => {
    let p: Project = newProject({ name: 'e', width: 1080, height: 1920, fps: 30 });
    const R = await asset(red, 'R');
    const B = await asset(blue, 'B');
    const T = await asset(tone, 'T');
    const P = await asset(png, 'P');
    p = addAssets(p, [R, B, T, P]);
    p = placeClips(p, [clipFromAsset(R), clipFromAsset(B)], 0); // 0-3 red, 3-6 blue
    p = trimClip(p, mainTrack(p).clips[0].id, 'start', 1000); // red 0-2, blue 2-5
    p = placeClips(p, [clipFromAsset(T)], 0);
    // white square overlay, top-left quadrant, 1s-2s
    p = placeClips(p, [{ ...clipFromAsset(P), durationMs: 1000 }], 1000);
    const ov = p.tracks.find((t) => t.kind === 'video')!.clips[0];
    p = updateClip(p, ov.id, (c) => {
      c.transform.scale = 0.2;
      c.transform.x = -300;
      c.transform.y = -600;
    });
    // a text layer; we hand-make its PNG as a magenta full-frame band
    const text = baseClip({ kind: 'text', durationMs: 1000, startMs: 3000 });
    p = placeClips(p, [text], 3000);
    const textPng = path.join(OUT, 'text.png');
    // transparent frame with an opaque magenta band at the bottom
    ff(['-f', 'lavfi', '-i', 'color=c=magenta:s=1080x220', '-f', 'lavfi', '-i', 'color=c=black@0.0:s=1080x1920,format=rgba',
      '-filter_complex', '[1][0]overlay=0:1700,format=rgba', '-frames:v', '1', textPng]);

    const out = path.join(OUT, 'export.mp4');
    const plan = buildExport(p, { height: 720, fps: 30, quality: 'recommended' }, out, new Map([[text.id, textPng]]));
    expect(plan.missing).toEqual([]);
    execFileSync('ffmpeg', plan.args, { stdio: ['ignore', 'ignore', 'pipe'] });

    const info = probeJson(out);
    const v = info.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
    const a = info.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
    expect([v.width, v.height]).toEqual([720, 1280]);
    expect(v.codec_name).toBe('h264');
    expect(a.codec_name).toBe('aac');
    expect(Math.abs(Number(info.format.duration) - 6)).toBeLessThan(0.15); // tone is 6s, longest

    const W = 720, H = 1280;
    expect(near(pixel(out, 0.5, W / 2, H / 2), [255, 0, 0])).toBe(true); // red
    expect(near(pixel(out, 2.5, W / 2, H / 2), [0, 0, 255])).toBe(true); // blue after the cut at 2s
    expect(near(pixel(out, 5.5, W / 2, H / 2), [0, 0, 0])).toBe(true); // past video: background
    // overlay square centred at (540-300, 960-600) in canvas px -> scaled to export
    const k = W / 1080;
    expect(near(pixel(out, 1.5, Math.round(240 * k), Math.round(360 * k)), [255, 255, 255])).toBe(true);
    expect(near(pixel(out, 0.5, Math.round(240 * k), Math.round(360 * k)), [0, 0, 0])).toBe(true); // not yet: letterbox above the 16:9 clip
    // text band at the bottom 3-4s only
    expect(near(pixel(out, 3.5, W / 2, H - 50), [255, 0, 255])).toBe(true);
    expect(near(pixel(out, 3.5, W / 2, H / 2), [0, 0, 255])).toBe(true); // transparent part shows video
    expect(near(pixel(out, 4.5, W / 2, H - 50), [0, 0, 0])).toBe(true); // text gone, letterbox
  });

  it('geometry: fit, scale, export size', () => {
    const canvas = { width: 1080, height: 1920, fps: 30, background: '#000000' };
    const c = baseClip({ kind: 'media', durationMs: 1000 });
    const pl = placeMedia(canvas, 1920, 1080, c);
    expect([pl.w, pl.h, pl.cx, pl.cy]).toEqual([1080, 608, 540, 960]);
    expect(exportSize(canvas, 1080)).toEqual({ w: 1080, h: 1920 });
    expect(exportSize({ ...canvas, width: 1920, height: 1080 }, 720)).toEqual({ w: 1280, h: 720 });
  });

  it('reports offline media instead of rendering', async () => {
    let p = newProject({ name: 'e', width: 1920, height: 1080, fps: 30 });
    const R = { ...(await asset(red, 'R')), status: 'offline' as const };
    p = addAssets(p, [R]);
    p = placeClips(p, [clipFromAsset(R)], 0);
    expect(buildExport(p, { height: 720, fps: 30, quality: 'low' }, '/tmp/x.mp4', new Map()).missing).toEqual(['red.mp4']);
  });
});
