import { describe, expect, it } from 'vitest';
import { appendEdit, insertEdit, overwriteEdit, sourceClip } from '../shared/threepoint';
import { addAssets, clipFromAsset, finalize, mainTrack, newProject, newTrack, projectDuration } from '../shared/timeline';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: false, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });
const song = (id: string, ms: number): MediaAsset => ({ ...vid(id, ms), kind: 'audio', hasVideo: false, hasAudio: true, width: 0, height: 0 });

/** A [0-4s] B [4-8s] on main, and a music bed under it. */
function base(): Project {
  let p = newProject({ name: 't', width: 1920, height: 1080, fps: 30 });
  p = addAssets(p, [vid('a', 10000), vid('b', 10000), vid('src', 20000), song('m', 30000)]);
  mainTrack(p).clips = ['a', 'b'].map((id, i) => ({ ...clipFromAsset(p.assets[i]), startMs: i * 4000, durationMs: 4000 }));
  p.tracks.push({ ...newTrack('audio'), clips: [{ ...clipFromAsset(p.assets[3]), durationMs: 8000 }] });
  return finalize(p);
}
const shape = (p: Project) => mainTrack(p).clips.map((c) => [c.assetId, c.startMs, c.durationMs, c.inMs]);
const src = (p: Project) => p.assets.find((a) => a.id === 'src')!;

describe('three-point editing', () => {
  it('the marked part of a source', () => {
    const a = vid('x', 10000);
    expect(sourceClip(a, 2000, 5000)).toMatchObject({ inMs: 2000, durationMs: 3000 });
    expect(sourceClip(a)).toMatchObject({ inMs: 0, durationMs: 10000 });
    expect(sourceClip(a, 9990, 3000)).toMatchObject({ inMs: 10000 - 100, durationMs: 100 }); // out before in: shortest clip
  });

  it('insert opens the timeline at the playhead', () => {
    const p = base();
    const q = insertEdit(p, src(p), sourceClip(src(p), 5000, 7000), 1000);
    expect(shape(q)).toEqual([['a', 0, 1000, 0], ['src', 1000, 2000, 5000], ['a', 3000, 3000, 1000], ['b', 6000, 4000, 0]]);
    expect(projectDuration(q)).toBe(10000);
  });

  it('overwrite replaces what is there, and nothing else moves', () => {
    const p = base();
    const q = overwriteEdit(p, src(p), sourceClip(src(p), 5000, 7000), 3000);
    expect(shape(q)).toEqual([['a', 0, 3000, 0], ['src', 3000, 2000, 5000], ['b', 5000, 3000, 1000]]);
    expect(projectDuration(q)).toBe(8000);
    expect(q.tracks.find((t) => t.kind === 'audio')!.clips[0].durationMs).toBe(8000);
  });

  it('append adds at the end of the main track; sound goes on an audio track', () => {
    const p = base();
    expect(shape(appendEdit(p, src(p), sourceClip(src(p), 0, 1000))).pop()).toEqual(['src', 8000, 1000, 0]);
    const m = p.assets.find((a) => a.id === 'm')!;
    const q = insertEdit(p, m, sourceClip(m, 0, 2000), 1000);
    expect(shape(q)).toEqual(shape(p)); // the main track isn't touched
    expect(q.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).length).toBe(2);
  });
});
