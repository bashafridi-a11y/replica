import { describe, expect, it } from 'vitest';
import { buildAudio } from '../shared/audio';
import { expandCompounds, makeCompound } from '../shared/compound';
import { describeFrame, frameLayers } from '../shared/frame';
import { addAssets, clipFromAsset, finalize, mainTrack, newProject, projectDuration, splitAt, trimClip } from '../shared/timeline';
import { deleteTimeline, duplicateTimeline, listTimelines, newTimeline, renameTimeline, switchTimeline } from '../shared/timelines';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });

function two(): Project {
  let p = newProject({ name: 't', width: 1920, height: 1080, fps: 30 });
  p = addAssets(p, [vid('a', 10000), vid('b', 10000)]);
  mainTrack(p).clips = ['a', 'b'].map((id, i) => ({ ...clipFromAsset(p.assets[i]), startMs: i * 4000, durationMs: 4000, inMs: 1000 }));
  return finalize({ ...p, markers: [{ t: 1000, name: 'x' }] });
}

describe('timelines', () => {
  it('new, switch, duplicate, rename, delete', () => {
    let p = two();
    p = newTimeline(p, 'B-roll');
    expect(listTimelines(p).map((t) => [t.name, t.open])).toEqual([['Timeline 1', false], ['B-roll', true]]);
    expect(mainTrack(p).clips).toEqual([]);
    expect(p.markers).toBeUndefined();
    const broll = p.timelineId!;
    p = switchTimeline(p, 'tl_main');
    expect(mainTrack(p).clips.map((c) => c.assetId)).toEqual(['a', 'b']);
    expect(p.markers).toEqual([{ t: 1000, name: 'x' }]);
    p = duplicateTimeline(p, 'Short cut');
    expect(listTimelines(p).map((t) => t.name)).toEqual(['Timeline 1', 'B-roll', 'Short cut']);
    const copy = mainTrack(p).clips;
    expect(copy.map((c) => c.assetId)).toEqual(['a', 'b']);
    const orig = p.timelines!.find((t) => t.id === 'tl_main')!.tracks.find((t) => t.kind === 'main')!.clips;
    expect(copy.map((c) => c.id)).not.toContain(orig[0].id); // its own clips
    p = renameTimeline(p, broll, 'Cutaways');
    p = deleteTimeline(p, broll);
    expect(listTimelines(p).map((t) => t.name)).toEqual(['Timeline 1', 'Short cut']);
    expect(deleteTimeline(p, p.timelineId!)).toBe(p); // the open one stays
  });
});

describe('compound clips', () => {
  it('fold clips into one clip that plays them', () => {
    const p = two();
    const { project: q, clipId } = makeCompound(p, mainTrack(p).clips.map((c) => c.id), 'Intro');
    const main = mainTrack(q).clips;
    expect(main.length).toBe(1);
    expect(main[0]).toMatchObject({ id: clipId, kind: 'compound', startMs: 0, durationMs: 8000 });
    expect(q.timelines!.map((t) => t.name)).toEqual(['Intro']);
    expect(projectDuration(q)).toBe(8000);
    // at 5 s it shows clip b, 1 s in, from 1 s into the video = 2 s
    const l = frameLayers(describeFrame(q, 5000));
    expect(l.map((x) => [x.assetId, x.sourceMs])).toEqual([['b', 2000]]);
  });

  it("the compound's position, size and fade apply inside; trims and splits move its start", () => {
    const p = two();
    let { project: q, clipId } = makeCompound(p, mainTrack(p).clips.map((c) => c.id));
    q = structuredClone(q);
    const c = mainTrack(q).clips[0];
    c.transform = { ...c.transform, x: 100, scale: 0.5 };
    c.opacity = 0.5;
    let l = frameLayers(describeFrame(q, 1000))[0];
    expect(l.cx).toBe(1920 / 2 + 100);
    expect(l.scale).toBe(0.5);
    expect(l.opacity).toBe(0.5);
    // trim 3 s off its start: it now opens on the inside's 3 s mark
    q = trimClip(q, clipId!, 'start', 3000);
    l = frameLayers(describeFrame(q, 0))[0];
    expect([l.assetId, l.sourceMs]).toEqual(['a', 4000]);
    // split at 2 s: the right half carries on inside
    q = splitAt(q, 2000, [clipId!]).project;
    const halves = mainTrack(q).clips;
    expect(halves.map((h) => [h.startMs, h.durationMs, h.inMs])).toEqual([[0, 2000, 3000], [2000, 3000, 5000]]);
    expect(frameLayers(describeFrame(q, 2500)).map((x) => [x.assetId, x.sourceMs])).toEqual([['b', 2500]]);
  });

  it('their sound is mixed, and compounds inside compounds play', () => {
    const p = two();
    const { project: q, clipId } = makeCompound(p, [mainTrack(p).clips[0].id]);
    const { project: r } = makeCompound(q, [clipId!]);
    expect(frameLayers(describeFrame(r, 500)).map((x) => x.assetId)).toEqual(['a']);
    const mix = buildAudio(r, '/tmp/x.wav');
    expect(mix.clips).toBe(2);
    expect(expandCompounds(r)).toBe(expandCompounds(r)); // worked out once per version of the project
  });

  it('a compound that contains itself does not loop forever', () => {
    const p = two();
    const { project: q } = makeCompound(p, [mainTrack(p).clips[0].id]);
    const inner = q.timelines![0];
    inner.tracks.find((t) => t.kind === 'main')!.clips.push({ ...mainTrack(q).clips[0], startMs: 4000 });
    expect(() => describeFrame(q, 100)).not.toThrow();
  });
});
