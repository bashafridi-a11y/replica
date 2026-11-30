import { describe, expect, it } from 'vitest';
import { addAssets, baseClip, clipFromAsset, defaultTextStyle, mainTrack, newProject, placeClips, setSpeed, setTransition, splitAt, updateClip } from '@core/timeline';
import type { MediaAsset } from '@core/types';
import { buildPlan, unsupportedOnMobile } from '../src/plan';

const media = (id: string, kind: MediaAsset['kind'], ms: number): MediaAsset => ({
  id, kind, path: `file:///m/${id}`, name: id, durationMs: ms, width: kind === 'audio' ? 0 : 1920, height: kind === 'audio' ? 0 : 1080, fps: 30,
  hasAudio: kind !== 'image', hasVideo: kind !== 'audio', codec: 'h264', sizeBytes: 1, status: 'ok',
});

describe('render plan for the phone exporters', () => {
  it('main sequence with a split, speed and a photo; text overlays; music and clip audio', () => {
    let p = newProject({ name: 'm', width: 1080, height: 1920, fps: 30 });
    p = addAssets(p, [media('v', 'video', 6000), media('i', 'image', 0), media('mu', 'audio', 20000)]);
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = splitAt(p, 2000, [mainTrack(p).clips[0].id]).project;
    p = setSpeed(p, mainTrack(p).clips[1].id, { rate: 2, keepPitch: true });
    p = placeClips(p, [clipFromAsset(p.assets[2])], 0);
    p = placeClips(p, [baseClip({ kind: 'text', durationMs: 1500, text: { ...defaultTextStyle(), content: 'Hello' } })], 500);
    p = placeClips(p, [baseClip({ kind: 'text', durationMs: 1500, text: { ...defaultTextStyle(), content: '   ' } })], 3000); // blank text is skipped
    const plan = buildPlan(p, 1080);
    expect([plan.width, plan.height, plan.fps]).toEqual([1080, 1920, 30]);
    expect(plan.video.map((v) => [v.kind, v.startMs, v.durationMs, v.inMs, v.speed])).toEqual([
      ['video', 0, 2000, 0, 1],
      ['video', 2000, 2000, 2000, 2],
      ['image', 4000, 3000, 0, 1],
    ]);
    expect(plan.overlays.map((o) => [o.startMs, o.durationMs])).toEqual([[500, 1500]]);
    expect(plan.audio.map((a) => [a.uri.split('/').pop(), a.startMs, a.speed])).toEqual([['v', 0, 1], ['v', 2000, 2], ['mu', 0, 1]]);
    expect(plan.durationMs).toBe(20000);
    expect(unsupportedOnMobile(p)).toEqual([]);
  });

  it('positions scale to the output size; muted tracks and silent clips have no audio', () => {
    let p = newProject({ name: 'm', width: 1920, height: 1080, fps: 25 });
    p = addAssets(p, [media('v', 'video', 4000)]);
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = updateClip(p, mainTrack(p).clips[0].id, (c) => { c.transform.x = 192; c.transform.scale = 0.5; c.volume = 0; });
    const plan = buildPlan(p, 720);
    expect([plan.width, plan.height]).toEqual([1280, 720]);
    expect(plan.video[0]).toMatchObject({ x: 128, scale: 0.5 });
    expect(plan.audio).toEqual([]);
  });

  it('flags desktop-only features in projects opened on the phone', () => {
    let p = newProject({ name: 'm', width: 1920, height: 1080, fps: 30 });
    p = addAssets(p, [media('a', 'video', 4000), media('b', 'video', 4000)]);
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = setTransition(p, mainTrack(p).clips[0].id, { type: 'dissolve', durationMs: 500 });
    p = updateClip(p, mainTrack(p).clips[1].id, (c) => { c.filter = { id: 'film', intensity: 1 }; });
    expect(unsupportedOnMobile(p).sort()).toEqual(['colour grading', 'transitions']);
  });
});
