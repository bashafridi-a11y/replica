import { describe, expect, it } from 'vitest';
import {
  clipFromAsset,
  deleteClips,
  duplicateClips,
  extractAudio,
  findClip,
  mainTrack,
  moveClip,
  newProject,
  placeClips,
  projectDuration,
  snap,
  splitAt,
  trimClip,
  addAssets,
  validateProject,
  pasteClips,
  baseClip,
  defaultTextStyle,
} from '../shared/timeline';
import { MediaAsset, Project } from '../shared/types';

const asset = (id: string, kind: MediaAsset['kind'], durationMs: number, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id, kind, path: `/m/${id}`, name: id, durationMs, width: 1920, height: 1080, fps: 30,
  hasAudio: kind !== 'image', hasVideo: kind !== 'audio', codec: 'h264', sizeBytes: 1, status: 'ok', ...extra,
});

function setup(): Project {
  let p = newProject({ name: 't', width: 1080, height: 1920, fps: 30 });
  p = addAssets(p, [asset('a', 'video', 5000), asset('b', 'video', 3000), asset('m', 'audio', 20000), asset('i', 'image', 0)]);
  return p;
}
const main = (p: Project) => mainTrack(p).clips;

describe('main track (magnetic)', () => {
  it('first video goes to main, packed from 0', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 999);
    expect(main(p).map((c) => [c.startMs, c.durationMs])).toEqual([[0, 5000], [5000, 3000]]);
    expect(projectDuration(p)).toBe(8000);
  });

  it('dropping onto main inserts at the nearest boundary and ripples', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    const m = mainTrack(p);
    p = placeClips(p, [clipFromAsset(p.assets[3])], 1000, m.id); // nearer the start of clip a
    expect(main(p).map((c) => c.assetId)).toEqual(['i', 'a', 'b']);
    expect(main(p).map((c) => c.startMs)).toEqual([0, 3000, 8000]);
  });

  it('delete ripples', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = deleteClips(p, [main(p)[0].id]);
    expect(main(p).map((c) => [c.assetId, c.startMs])).toEqual([['b', 0]]);
  });

  it('split keeps source continuity', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    const { project, created } = splitAt(p, 2000, []);
    const [l, r] = main(project);
    expect([l.durationMs, r.startMs, r.inMs, r.durationMs]).toEqual([2000, 2000, 2000, 3000]);
    expect(created).toEqual([r.id]);
  });

  it('trim start on main shortens and ripples, moves in-point', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    p = trimClip(p, main(p)[0].id, 'start', 1500);
    expect(main(p).map((c) => [c.startMs, c.inMs, c.durationMs])).toEqual([[0, 1500, 3500], [3500, 0, 3000]]);
  });

  it('trim end cannot exceed the source', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[1])], 0);
    p = trimClip(p, main(p)[0].id, 'end', 60000);
    expect(main(p)[0].durationMs).toBe(3000);
    p = trimClip(p, main(p)[0].id, 'end', 10);
    expect(main(p)[0].durationMs).toBe(100);
  });

  it('trim start cannot go before in-point 0', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[1])], 0);
    p = trimClip(p, main(p)[0].id, 'start', -5000);
    expect(main(p)[0].durationMs).toBe(3000);
    expect(main(p)[0].inMs).toBe(0);
  });

  it('images can be stretched beyond their default length', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[3])], 0);
    p = trimClip(p, main(p)[0].id, 'end', 12000);
    expect(main(p)[0].durationMs).toBe(12000);
  });

  it('move on main reorders', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    const first = main(p)[0].id;
    p = moveClip(p, first, mainTrack(p).id, 7900);
    expect(main(p).map((c) => c.assetId)).toEqual(['b', 'a']);
  });
});

describe('overlay and audio tracks', () => {
  it('audio goes to an audio track at the drop time; overlapping drop makes a second track', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = placeClips(p, [clipFromAsset(p.assets[2])], 1000);
    p = placeClips(p, [clipFromAsset(p.assets[2])], 2000);
    const audio = p.tracks.filter((t) => t.kind === 'audio');
    expect(audio).toHaveLength(2);
    expect(audio.every((t) => t.clips.length === 1)).toBe(true);
  });

  it('second video when main has clips goes to an overlay track', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = placeClips(p, [clipFromAsset(p.assets[1])], 1000);
    const ov = p.tracks.find((t) => t.kind === 'video')!;
    expect(ov.clips[0].startMs).toBe(1000);
    expect(main(p)).toHaveLength(1);
  });

  it('moving onto an occupied slot snaps into a nearby gap or a new track', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = placeClips(p, [clipFromAsset(p.assets[2])], 0);
    p = placeClips(p, [baseClip({ kind: 'media', assetId: 'm', durationMs: 1000 })], 25000);
    const t = p.tracks.find((t) => t.kind === 'audio')!;
    const small = t.clips[1];
    p = moveClip(p, small.id, t.id, 19500);
    const t2 = p.tracks.filter((t) => t.kind === 'audio');
    const clips = t2.flatMap((t) => t.clips);
    // no overlaps on any track
    for (const tr of t2) {
      const cs = [...tr.clips].sort((a, b) => a.startMs - b.startMs);
      for (let i = 1; i < cs.length; i++) expect(cs[i].startMs).toBeGreaterThanOrEqual(cs[i - 1].startMs + cs[i - 1].durationMs);
    }
    expect(clips).toHaveLength(2);
  });

  it('empty overlay tracks are removed', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = placeClips(p, [clipFromAsset(p.assets[2])], 0);
    const id = p.tracks.find((t) => t.kind === 'audio')!.clips[0].id;
    p = deleteClips(p, [id]);
    expect(p.tracks.map((t) => t.kind)).toEqual(['main']);
  });

  it('text clips go to text tracks', () => {
    let p = setup();
    p = placeClips(p, [baseClip({ kind: 'text', durationMs: 3000, text: defaultTextStyle() })], 500);
    expect(p.tracks.find((t) => t.kind === 'text')!.clips[0].startMs).toBe(500);
  });
});

describe('linked audio', () => {
  it('extract audio links, silences the video, and follows trims, moves, splits and deletes', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[1]), clipFromAsset(p.assets[0])], 0);
    const vid = main(p)[1];
    p = extractAudio(p, vid.id);
    const aud = () => p.tracks.find((t) => t.kind === 'audio')!.clips[0];
    expect(findClip(p, vid.id)!.clip.volume).toBe(0);
    expect(aud().audioOnly).toBe(true);
    expect([aud().startMs, aud().durationMs]).toEqual([3000, 5000]);

    p = trimClip(p, vid.id, 'start', 4000);
    expect([aud().startMs, aud().inMs, aud().durationMs]).toEqual([3000, 1000, 4000]);

    p = moveClip(p, vid.id, mainTrack(p).id, 0);
    expect(aud().startMs).toBe(0);

    const s = splitAt(p, 1000, [vid.id]);
    p = s.project;
    const audios = p.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips);
    expect(audios).toHaveLength(2);
    expect(new Set(audios.map((c) => c.linkId)).size).toBe(2);

    p = deleteClips(p, [vid.id]);
    expect(p.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips)).toHaveLength(1);
  });
});

describe('misc', () => {
  it('snap picks the nearest point within threshold', () => {
    expect(snap(1040, [0, 1000, 1100], 50)).toEqual({ ms: 1000, hit: 1000 });
    expect(snap(1300, [0, 1000], 50)).toEqual({ ms: 1300, hit: null });
  });

  it('duplicate and paste never overlap', () => {
    let p = setup();
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    p = placeClips(p, [clipFromAsset(p.assets[2])], 0);
    const aud = p.tracks.find((t) => t.kind === 'audio')!.clips[0];
    p = duplicateClips(p, [aud.id]).project;
    p = pasteClips(p, [aud], 0).project;
    const audioClips = p.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips);
    expect(audioClips).toHaveLength(3);
    expect(main(p)).toHaveLength(1);
  });

  it('validate rejects garbage and repairs a missing main track', () => {
    expect(() => validateProject(null)).toThrow();
    expect(() => validateProject({ version: 99 })).toThrow(/version/);
    const p = setup();
    const broken = { ...p, tracks: [] };
    expect(validateProject(broken).tracks[0].kind).toBe('main');
  });
});
