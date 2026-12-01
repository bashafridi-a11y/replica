import { describe, expect, it } from 'vitest';
import { propAt } from '../shared/anim';
import { beatGrid, beatPeriod, bpm } from '../shared/beats';
import { buildMontage, cutPoints } from '../shared/montage';
import { addAssets, mainTrack, newProject, projectDuration } from '../shared/timeline';
import type { MediaAsset } from '../shared/types';

/** Made-up music: a kick every beat (loud), an off-beat hat (quiet), some noise; peaks every 10 ms. */
function song(bpmValue: number, seconds: number, offsetMs = 0): Uint8Array {
  const n = seconds * 100;
  const out = new Uint8Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const period = 60000 / bpmValue;
  for (let i = 0; i < n; i++) out[i] = 30 + rnd() * 10;
  const hit = (ms: number, amp: number) => {
    for (let k = 0; k < 12; k++) {
      const i = Math.round(ms / 10) + k;
      if (i < n) out[i] = Math.max(out[i], Math.round(30 + amp * Math.exp(-k / 3)));
    }
  };
  for (let t = offsetMs; t < seconds * 1000; t += period) {
    hit(t, 200);
    hit(t + period / 2, 70);
  }
  return out;
}

describe('beats', () => {
  it('finds the tempo, not the off-beat', () => {
    expect(bpm(beatPeriod(song(120, 30))!)).toBe(120);
    expect(bpm(beatPeriod(song(100, 30))!)).toBe(100);
    expect(Math.abs(bpm(beatPeriod(song(128, 30))!) - 128)).toBeLessThanOrEqual(1);
  });

  it('puts the grid on the kicks, even when the song starts late', () => {
    const grid = beatGrid(song(120, 20, 230));
    expect(grid.length).toBeGreaterThanOrEqual(38);
    for (const b of grid.slice(0, 30)) expect(Math.abs(((b - 230) % 500 + 500) % 500 - 0) % 500).toBeLessThanOrEqual(30);
  });

  it('gives up on noise without a pulse', () => {
    let seed = 11;
    const n = new Uint8Array(3000).map(() => 30 + Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * 40));
    expect(beatPeriod(n)).toBeNull();
  });
});

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });
const photo = (id: string): MediaAsset => ({ ...vid(id, 0), kind: 'image', width: 1080, height: 1350, hasAudio: false });
const music = (ms: number): MediaAsset => ({ ...vid('music', ms), kind: 'audio', width: 0, height: 0, hasVideo: false });

describe('montage', () => {
  const beats = Array.from({ length: 60 }, (_, i) => 250 + i * 500); // 120 BPM, first beat at 0.25 s
  const media = [vid('a', 20000), photo('p'), vid('b', 8000)];
  const project = () => addAssets(newProject({ name: 'm', width: 1080, height: 1920, fps: 30 }), [...media, music(30000)]);

  it('cuts every n beats', () => {
    expect(cutPoints([500, 1000, 1500, 2000, 2500], 2, 3000)).toEqual([0, 1000, 2000, 3000]);
  });

  it('cuts on beats, fills the frame, mutes the clips and puts the music under it', () => {
    const { project: q, report } = buildMontage(project(), { music: music(30000), media, beats, pace: 'medium' });
    expect(report.beatsPerShot).toBe(3); // 1.4 s at 0.5 s a beat
    const main = mainTrack(q).clips;
    expect(main.length).toBe(report.shots);
    for (const c of main.slice(1)) expect(beats).toContain(c.startMs);
    // back to back, no gaps
    main.forEach((c, i) => i && expect(c.startMs).toBe(main[i - 1].startMs + main[i - 1].durationMs));
    expect(main.map((c) => c.assetId).slice(0, 4)).toEqual(['a', 'p', 'b', 'a']);
    const a = main.filter((c) => c.assetId === 'a');
    expect(new Set(a.map((c) => c.inMs)).size).toBe(a.length); // each time a new moment of the video
    for (const c of a) {
      expect(c.volume).toBe(0);
      expect(c.inMs + c.durationMs).toBeLessThanOrEqual(20000);
      expect(c.transform.scale).toBeCloseTo((1920 / 1080) / (1080 / 1920)); // cover a vertical frame
    }
    const ph = main.find((c) => c.assetId === 'p')!;
    expect(propAt(ph, 'scale', ph.durationMs)).not.toBeCloseTo(propAt(ph, 'scale', 0)); // photos drift
    const tune = q.tracks.find((t) => t.kind === 'audio')!.clips[0];
    expect(tune.assetId).toBe('music');
    expect(tune.startMs).toBe(0);
    expect(tune.durationMs).toBe(projectDuration(q));
    expect(report.durationMs).toBe(30000);
  });

  it('pace and length: fast cuts on every beat, a 15 s montage ends on a beat', () => {
    const { project: q, report } = buildMontage(project(), { music: music(30000), media, beats, pace: 'fast', maxMs: 15000 });
    expect(report.beatsPerShot).toBe(1);
    expect(beats).toContain(report.durationMs);
    expect(report.durationMs).toBeLessThanOrEqual(15000);
    expect(projectDuration(q)).toBe(report.durationMs);
  });

  it('a short video is skipped for a shot it cannot fill', () => {
    const short = [vid('tiny', 900), photo('p')];
    const { project: q } = buildMontage(addAssets(newProject({ name: 'm', width: 1080, height: 1920, fps: 30 }), [...short, music(10000)]), { music: music(10000), media: short, beats, pace: 'slow' });
    expect(mainTrack(q).clips.every((c) => c.assetId === 'p')).toBe(true);
  });

  it('bump: each shot starts slightly zoomed and settles', () => {
    const { project: q } = buildMontage(project(), { music: music(30000), media, beats, pace: 'medium', bump: true });
    const c = mainTrack(q).clips[0];
    expect(propAt(c, 'scale', 0)).toBeGreaterThan(propAt(c, 'scale', 400) * 1.04);
  });

  it('explains what is missing', () => {
    expect(() => buildMontage(project(), { music: music(30000), media: [], beats, pace: 'medium' })).toThrow(/videos or photos/);
    expect(() => buildMontage(project(), { music: music(30000), media, beats: [100], pace: 'medium' })).toThrow(/steady beat/);
  });
});
