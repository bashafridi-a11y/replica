import { describe, expect, it } from 'vitest';
import { addAssets, clipFromAsset, mainTrack, MIN_CLIP_MS, newProject, newTrack, finalize, projectDuration } from '../shared/timeline';
import { rollEdit, slideEdit, slipEdit } from '../shared/trim';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: false, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });

/** Three clips on the main track, each showing 2 s from 1 s into a 10 s video: A [0-2s] B [2-4s] C [4-6s]. */
function three(): Project {
  let p = newProject({ name: 't', width: 1920, height: 1080, fps: 30 });
  p = addAssets(p, [vid('a', 10000), vid('b', 10000), vid('c', 10000)]);
  mainTrack(p).clips = ['a', 'b', 'c'].map((id, i) => ({ ...clipFromAsset(p.assets.find((x) => x.id === id)!), startMs: i * 2000, inMs: 1000, durationMs: 2000 }));
  return finalize(p);
}
const shape = (p: Project) => mainTrack(p).clips.map((c) => [c.assetId, c.startMs, c.durationMs, c.inMs]);

describe('roll', () => {
  it('moves the cut: the first clip longer, the next shorter, nothing else moves', () => {
    const p = three();
    const q = rollEdit(p, mainTrack(p).clips[0].id, 500);
    expect(shape(q)).toEqual([['a', 0, 2500, 1000], ['b', 2500, 1500, 1500], ['c', 4000, 2000, 1000]]);
    expect(projectDuration(q)).toBe(projectDuration(p));
  });

  it('stops where the media or the shortest clip runs out', () => {
    const p = three();
    expect(shape(rollEdit(p, mainTrack(p).clips[0].id, -5000))[1]).toEqual(['b', 2000 - 1000, 3000, 0]); // b's source starts at 0
    expect(shape(rollEdit(p, mainTrack(p).clips[0].id, 5000))[1][2]).toBe(MIN_CLIP_MS); // b can't vanish
  });
});

describe('slip', () => {
  it('shows a different part of the source in the same place', () => {
    const p = three();
    const q = slipEdit(p, mainTrack(p).clips[1].id, 3000);
    expect(shape(q)).toEqual([['a', 0, 2000, 1000], ['b', 2000, 2000, 4000], ['c', 4000, 2000, 1000]]);
    expect(shape(slipEdit(p, mainTrack(p).clips[1].id, 99999))[1][3]).toBe(8000); // up to the end of the video
    expect(shape(slipEdit(p, mainTrack(p).clips[1].id, -99999))[1][3]).toBe(0);
  });
});

describe('slide', () => {
  it('moves the clip between its neighbours, which give and take the time', () => {
    const p = three();
    const q = slideEdit(p, mainTrack(p).clips[1].id, 700);
    expect(shape(q)).toEqual([['a', 0, 2700, 1000], ['b', 2700, 2000, 1000], ['c', 4700, 1300, 1700]]);
    expect(projectDuration(q)).toBe(projectDuration(p));
  });

  it('needs a neighbour on each side', () => {
    const p = three();
    expect(slideEdit(p, mainTrack(p).clips[0].id, 500)).toBe(p);
  });

  it('works on an overlay track when the clips touch', () => {
    let p = newProject({ name: 't', width: 1920, height: 1080, fps: 30 });
    p = addAssets(p, [vid('a', 10000)]);
    const tr_ = { ...newTrack('video'), clips: [0, 2000, 4000].map((s) => ({ ...clipFromAsset(p.assets[0]), startMs: s, inMs: 1000, durationMs: 2000 })) };
    p = finalize({ ...p, tracks: [...p.tracks, tr_] });
    const ov = () => p.tracks.find((t) => t.kind === 'video')!;
    const q = slideEdit(p, ov().clips[1].id, -500);
    const clips = q.tracks.find((t) => t.kind === 'video')!.clips.map((c) => [c.startMs, c.durationMs, c.inMs]);
    expect(clips).toEqual([[0, 1500, 1000], [1500, 2000, 1000], [3500, 2500, 500]]);
  });
});
