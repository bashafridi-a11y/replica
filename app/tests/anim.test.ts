import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { avgSpeed, ease, keyValue, setKeyframe, sourceTime, SPEED_CURVES, visualAt } from '../shared/anim';
import { buildAudio, keyframeExpr } from '../shared/audio';
import { describeFrame, frameLayers, videoSource } from '../shared/frame';
import { addAssets, baseClip, clipFromAsset, mainTrack, newProject, placeClips, setSpeed, setTransition, splitAt, trimClip, updateClip, validateProject } from '../shared/timeline';
import type { Keyframe, MediaAsset, Project } from '../shared/types';

const asset = (id: string, kind: MediaAsset['kind'], durationMs: number, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id, kind, path: `/m/${id}`, name: id, durationMs, width: 1920, height: 1080, fps: 30,
  hasAudio: kind !== 'image', hasVideo: kind !== 'audio', codec: 'h264', sizeBytes: 1, status: 'ok', ...extra,
});
function setup(): Project {
  const p = newProject({ name: 't', width: 1920, height: 1080, fps: 30 });
  return addAssets(p, [asset('a', 'video', 10000), asset('b', 'video', 6000), asset('m', 'audio', 20000)]);
}
const main = (p: Project) => mainTrack(p).clips;

describe('keyframes', () => {
  const kfs: Keyframe[] = [{ t: 0, v: 0, ease: 'linear' }, { t: 1000, v: 100, ease: 'easeIn' }, { t: 2000, v: 0, ease: 'linear' }];
  it('interpolates with easing and clamps outside', () => {
    expect(keyValue(kfs, -5, 7)).toBe(0);
    expect(keyValue(kfs, 500, 7)).toBe(50);
    expect(keyValue(kfs, 1500, 7)).toBeCloseTo(100 - 100 * 0.125);
    expect(keyValue(kfs, 3000, 7)).toBe(0);
    expect(keyValue(undefined, 3000, 7)).toBe(7);
  });
  it('setKeyframe replaces near-duplicates and sorts', () => {
    const k = setKeyframe(setKeyframe(undefined, 500, 1), 10, 2);
    expect(setKeyframe(k, 505, 9).map((x) => [x.t, x.v])).toEqual([[10, 2], [505, 9]]);
  });
  it('ffmpeg volume expression matches keyValue', () => {
    const expr = keyframeExpr(kfs);
    for (const ms of [0, 250, 999, 1200, 1700, 2500]) {
      const t = ms / 1000;
      const js = keyValue(kfs, ms, 0);
      // evaluate the ffmpeg expression in JS (same grammar for these functions)
      const f = new Function('t', 'if_', 'lt', 'pow', 'clip', `return ${expr.replace(/\bif\(/g, 'if_(')};`);
      const v = f(t, (c: number, a: number, b: number) => (c ? a : b), (a: number, b: number) => (a < b ? 1 : 0), Math.pow, (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)));
      expect(v).toBeCloseTo(js, 4);
    }
  });
  it('split and trim carry keyframes with the content', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    const id = main(p)[0].id;
    p = updateClip(p, id, (c) => { c.keyframes = { x: [{ t: 0, v: 0, ease: 'linear' }, { t: 4000, v: 400, ease: 'linear' }] }; });
    const r = splitAt(p, 2000, []);
    const [l, rt] = main(r.project);
    expect(l.keyframes!.x!.map((k) => [k.t, k.v])).toEqual([[0, 0], [2000, 200]]);
    expect(rt.keyframes!.x!.map((k) => [k.t, k.v])).toEqual([[0, 200], [2000, 400]]);
    const tr = trimClip(p, id, 'start', 1000);
    expect(main(tr)[0].keyframes!.x![0]).toMatchObject({ t: 0, v: 100 });
  });
});

describe('speed', () => {
  it('constant speed shortens the clip and keeps the source range', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = setSpeed(p, main(p)[0].id, { rate: 2, keepPitch: true });
    expect(main(p)[0].durationMs).toBe(5000);
    expect(main(p)[1].startMs).toBe(5000);
    expect(sourceTime(main(p)[0], 2500)).toBe(5000);
    // trimming at 2x moves the in-point twice as far
    p = trimClip(p, main(p)[0].id, 'start', 1000);
    expect(main(p)[0].inMs).toBe(2000);
    expect(main(p)[0].durationMs).toBe(4000);
  });
  it('curves integrate to the source span and split exactly', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    const c0 = main(p)[0];
    const curve = SPEED_CURVES.find((c) => c.name === 'Bullet')!;
    p = setSpeed(p, c0.id, { rate: 1, curve, keepPitch: true });
    const c = main(p)[0];
    expect(Math.abs(sourceTime(c, c.durationMs) - 10000)).toBeLessThan(5);
    expect(avgSpeed(c.speed)).toBeGreaterThan(1); // Bullet is fast on average
    // monotonic
    let prev = -1;
    for (let t = 0; t <= c.durationMs; t += 50) {
      const s = sourceTime(c, t);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    const mid = sourceTime(c, 1000);
    const r = splitAt(p, 1000, []);
    const [l, rt] = main(r.project);
    expect(l.speed?.curve).toBeUndefined();
    expect(sourceTime(l, l.durationMs)).toBeCloseTo(mid, 0);
    expect(rt.inMs).toBeCloseTo(mid, 0);
    expect(sourceTime(rt, rt.durationMs)).toBeCloseTo(10000, -1);
  });
  it('reversed clips read the reversed variant backwards in time', () => {
    const a = asset('a', 'video', 10000, { variants: { reversed: '/r.mp4' } });
    const c = baseClip({ kind: 'media', assetId: 'a', durationMs: 4000, inMs: 1000, reversed: true });
    expect(videoSource(a, c, 0)).toEqual({ file: '/r.mp4', ms: 9000, fallback: false });
    expect(videoSource({ ...a, variants: {} }, c, 0).fallback).toBe(true);
  });
});

describe('transitions and animations', () => {
  it('overlaps the next clip, capped at half of either clip, and frames show both', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = setTransition(p, main(p)[0].id, { type: 'dissolve', durationMs: 1000 });
    expect(main(p)[1].startMs).toBe(9000);
    const f = describeFrame(p, 9500);
    expect(f.items).toHaveLength(1);
    expect(f.items[0]).toMatchObject({ type: 'transition', progress: 0.5 });
    expect(frameLayers(f).map((l) => l.sourceMs)).toEqual([9500, 500]);
    p = setTransition(p, main(p)[0].id, { type: 'dissolve', durationMs: 60000 });
    expect(main(p)[0].transition!.durationMs).toBe(3000);
    // last clip can't keep a transition
    p = setTransition(p, main(p)[1].id, { type: 'dissolve', durationMs: 500 });
    expect(main(p)[1].transition).toBeUndefined();
  });
  it('in/out animations settle to the base transform', () => {
    const c = baseClip({ kind: 'text', durationMs: 3000, anim: { in: { type: 'slideLeft', durationMs: 500 }, out: { type: 'fade', durationMs: 500 } } });
    expect(visualAt(c, 0, 1000, 1000).x).toBeGreaterThan(400);
    expect(visualAt(c, 1000, 1000, 1000)).toMatchObject({ x: 0, opacity: 1, scale: 1 });
    expect(visualAt(c, 2999, 1000, 1000).opacity).toBeLessThan(0.05);
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5);
  });
  it('v1 projects migrate to v2', () => {
    const p = { ...setup(), version: 1 };
    expect(validateProject(p).version).toBe(2);
  });
});

describe('audio render (ffmpeg)', () => {
  const OUT = path.join(__dirname, '.out');
  it('applies speed, volume keyframes and mixing', () => {
    fs.mkdirSync(OUT, { recursive: true });
    const tone = path.join(OUT, 'tone4.wav');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=4:sample_rate=48000', tone]); // ffmpeg's sine peaks at -18 dB
    let p = newProject({ name: 'a', width: 1920, height: 1080, fps: 30 });
    p = addAssets(p, [asset('T', 'audio', 4000, { path: tone, channels: 1 })]);
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    const id = p.tracks.find((t) => t.kind === 'audio')!.clips[0].id;
    p = setSpeed(p, id, { rate: 2, keepPitch: true });
    p = updateClip(p, id, (c) => { c.keyframes = { volume: [{ t: 0, v: 0, ease: 'linear' }, { t: 2000, v: 1, ease: 'linear' }] }; });
    const out = path.join(OUT, 'mix.wav');
    const plan = buildAudio(p, out);
    expect(plan.clips).toBe(1);
    execFileSync('ffmpeg', plan.args);
    const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString());
    expect(Math.abs(dur - 2)).toBeLessThan(0.05);
    // quiet at the start (ramp from 0), loud at the end
    const lvl = (ss: number) => {
      const res = require('child_process').spawnSync('ffmpeg', ['-hide_banner', '-ss', String(ss), '-t', '0.2', '-i', out, '-af', 'volumedetect', '-f', 'null', '-']);
      return Number(/max_volume: (-?[\d.]+) dB/.exec(res.stderr.toString())![1]);
    };
    expect(lvl(0.05)).toBeLessThan(-35); // volume ramps up from 0
    expect(lvl(1.75)).toBeGreaterThan(-20.5); // ~0.9 gain near the end
    expect(lvl(1.75)).toBeLessThan(-17.5);
  });
});
