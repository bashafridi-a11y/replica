import { describe, expect, it } from 'vitest';
import { expandCompounds } from '../shared/compound';
import { angleNames, makeMulticam, multicamAt, setMulticamAudio, switchAngle, syncAngles, syncOffset } from '../shared/multicam';
import type { MediaAsset, Project } from '../shared/types';

// a "recording": claps and words at random moments, as waveform peaks (100 per second)
function scene(seconds: number, seed = 7): Uint8Array {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = new Uint8Array(seconds * 100);
  let level = 10;
  for (let i = 0; i < out.length; i++) {
    if (rnd() < 0.03) level = 40 + rnd() * 200; // something loud starts
    level = Math.max(8, level * 0.93);
    out[i] = Math.round(level);
  }
  return out;
}
/** What a camera that started `startS` seconds into the scene and ran `lenS` seconds heard, quieter and noisier. */
function camera(whole: Uint8Array, startS: number, lenS: number, gain: number, seed: number): Uint8Array {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out = new Uint8Array(lenS * 100);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.round((whole[startS * 100 + i] ?? 0) * gain + rnd() * 12));
  return out;
}

describe('sync by sound', () => {
  it('finds how much later each camera started, despite level and noise differences', () => {
    const whole = scene(60);
    const a = camera(whole, 2, 40, 1, 1); // started 2 s in
    const b = camera(whole, 9.5 as unknown as number, 30, 0.5, 2);
    // 9.5 s: camera() indexes whole by startS*100
    const r = syncOffset(a, b);
    expect(Math.abs(r.offsetMs - 7500)).toBeLessThanOrEqual(20);
    expect(r.confidence).toBeGreaterThan(0.2);
    // a camera that started before the reference: negative
    const c = camera(whole, 0, 20, 1.4, 3);
    expect(Math.abs(syncOffset(a, c).offsetMs + 2000)).toBeLessThanOrEqual(20);
  });

  it('puts all angles on one clock starting at 0', () => {
    const whole = scene(60, 11);
    const r = syncAngles([camera(whole, 5, 30, 1, 1), camera(whole, 1, 30, 0.7, 2), camera(whole, 12, 20, 1.2, 3)]);
    expect(r.startMs.map((x) => Math.round(x / 10) * 10)).toEqual([4000, 0, 11000]);
  });

  it('says when nothing lines up', () => {
    const r = syncOffset(scene(30, 1), scene(30, 99));
    expect(r.confidence).toBeLessThan(0.3);
  });
});

const asset = (id: string, durationMs: number): MediaAsset => ({ id, kind: 'video', path: `/${id}.mp4`, name: `${id}.mp4`, durationMs, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });
const A = [asset('wide', 20_000), asset('close', 15_000), asset('side', 10_000)];
const proj = (): Project => ({ version: 2, id: 'p', name: 'p', createdAt: '', updatedAt: '', canvas: { width: 1920, height: 1080, fps: 30, background: '#000' }, assets: A, tracks: [{ id: 'm', kind: 'main', locked: false, muted: false, hidden: false, clips: [] }] } as unknown as Project);

describe('multicam clip', () => {
  it('holds the angles lined up and shows one, with the sound of one', () => {
    const { project, clipId } = makeMulticam(proj(), A, [0, 3000, 6000], 0);
    const c = project.tracks[0].clips.find((x) => x.id === clipId)!;
    expect(c.durationMs).toBe(20_000);
    expect(angleNames(project, c)).toEqual(['wide.mp4', 'close.mp4', 'side.mp4']);
    const flat = expandCompounds(project).tracks.flatMap((t) => t.clips);
    expect(flat.map((x) => [x.assetId, !!x.audioOnly, x.volume])).toEqual([['wide', false, 1]]);
    // show "close" but keep the wide camera's microphone
    const q = switchAngle(project, 0, 1).project;
    const flat2 = expandCompounds(q).tracks.flatMap((t) => t.clips);
    expect(flat2.map((x) => [x.assetId, !!x.audioOnly, x.volume]).sort()).toEqual([['close', false, 0], ['wide', true, 1]]);
    expect(flat2.find((x) => x.assetId === 'close')!.startMs).toBe(3000);
  });

  it('switching cuts at the playhead; later switches keep earlier ones', () => {
    let p = makeMulticam(proj(), A, [0, 3000, 6000], 0).project;
    p = switchAngle(p, 5000, 1).project;
    p = switchAngle(p, 8000, 2).project;
    const pieces = p.tracks[0].clips.map((c) => [c.startMs, c.durationMs, c.multicam!.angle]);
    expect(pieces).toEqual([[0, 5000, 0], [5000, 3000, 1], [8000, 12000, 2]]);
    // what's on screen at each moment
    const at = (t: number) => expandCompounds(p).tracks.flatMap((tr) => tr.clips).filter((c) => !c.audioOnly && t >= c.startMs && t < c.startMs + c.durationMs).map((c) => c.assetId);
    expect(at(1000)).toEqual(['wide']);
    expect(at(6000)).toEqual(['close']);
    expect(at(9000)).toEqual(['side']);
    // switching right at a cut changes that piece instead of making a sliver
    p = switchAngle(p, 5000 + 30, 2).project;
    expect(p.tracks[0].clips.length).toBe(3);
    expect(multicamAt(p, 6000)!.multicam!.angle).toBe(2);
  });

  it('the heard angle changes for every piece at once', () => {
    let p = makeMulticam(proj(), A, [0, 3000, 6000], 0).project;
    p = switchAngle(p, 5000, 1).project;
    const tl = p.tracks[0].clips[0].compound!.timelineId;
    p = setMulticamAudio(p, tl, 2);
    expect(p.tracks[0].clips.every((c) => c.multicam!.audio === 2)).toBe(true);
  });
});
