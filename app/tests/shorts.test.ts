import { describe, expect, it } from 'vitest';
import { buildLines, captionStyle, lineToClip } from '../shared/captions';
import { buildShort, findMoments } from '../shared/shorts';
import { addAssets, clipFromAsset, finalize, mainTrack, newProject, newTrack, placeClips, projectDuration } from '../shared/timeline';
import { transcriptWords } from '../shared/transcript';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });
const song = (id: string, ms: number): MediaAsset => ({ ...vid(id, ms), kind: 'audio', width: 0, height: 0, hasVideo: false });

/** Sentences spoken at 3 words a second; `pause` is extra silence after a sentence. */
function speak(sentences: { text: string; pause?: number }[]): { words: [string, number, number][]; marks: Map<string, number> } {
  const words: [string, number, number][] = [];
  const marks = new Map<string, number>();
  let t = 500;
  for (const s of sentences) {
    marks.set(s.text, t);
    for (const w of s.text.split(' ')) {
      words.push([w, t, t + 300]);
      t += 330;
    }
    t += 400 + (s.pause ?? 0);
  }
  return { words, marks };
}

function talk(words: [string, number, number][], ms: number, laughs: [number, number][] = []): Project {
  let p = newProject({ name: 'long', width: 1920, height: 1080, fps: 30 });
  p = addAssets(p, [vid('v', ms), song('s', ms)]);
  p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
  const music = { ...newTrack('audio'), clips: [{ ...clipFromAsset(p.assets[1]), startMs: 0 }] };
  const clips = buildLines(words.map(([text, start, end]) => ({ text, start, end }))).map((l) => lineToClip(l, captionStyle('classic')));
  return finalize({ ...p, tracks: [...p.tracks, music, { ...newTrack('text'), captions: true, clips }], soundEvents: laughs.map(([start, end]) => ({ start, end, kind: 'laugh' as const })) });
}

const filler = (n: number, pre: string) => Array.from({ length: n }, (_, i) => ({ text: `${pre} it was a thing that we did on the day number ${i} of the trip.`, pause: 2500 }));
const SCRIPT = [
  ...filler(6, 'and then'),
  { text: 'Why do most people fail at editing?' },
  { text: 'They cut too late and lose the viewer in the first second!' },
  { text: 'The secret is to open with the best line you have.' },
  { text: 'Then cut every pause that does not earn its place.' },
  { text: 'It is the biggest mistake I see, honestly.' },
  { text: 'Do that and your videos feel twice as fast.' },
  ...filler(6, 'but also'),
  { text: 'I once deleted a whole wedding film by accident.' },
  { text: 'The couple called me the next morning to say thanks!' },
  { text: 'They had not watched it yet.', pause: 1500 },
  { text: 'I learned to keep backups that week.' },
  { text: 'Now every project goes to two drives before I touch it.' },
  { text: 'That is the whole story, really.' },
  ...filler(4, 'so anyway'),
];

describe('long video to shorts', () => {
  const { words, marks } = speak(SCRIPT);
  const end = words[words.length - 1][2] + 1000;
  const story = marks.get('They had not watched it yet.')!;
  const p = talk(words, end, [[story + 2400, story + 3400]]);

  it('finds the hook and the funny story, not the rambling', () => {
    const ms = findMoments(p, { count: 3, minMs: 15000, maxMs: 30000 });
    expect(ms.length).toBeGreaterThanOrEqual(2);
    expect(ms[0].start).toBe(marks.get('Why do most people fail at editing?'));
    expect(ms[0].title).toBe('Why do most people fail at editing?');
    expect(ms[0].reasons).toContain('Opens with a question');
    expect(ms[0].score).toBe(100);
    const funny = ms.find((m) => m.reasons.includes('Laughter'))!;
    expect(funny.start).toBe(marks.get('I once deleted a whole wedding film by accident.'));
    // never starts mid-thought, and moments don't overlap
    for (const m of ms) expect(m.title).not.toMatch(/^(and|but|so) /i);
    for (const a of ms) for (const b of ms) if (a !== b) expect(a.start < b.end && a.end > b.start).toBe(false);
    for (const m of ms) {
      expect(m.end - m.start).toBeGreaterThanOrEqual(15000);
      expect(m.end - m.start).toBeLessThanOrEqual(30000);
    }
  });

  it('louder parts score higher when loudness is known', () => {
    const loud = marks.get('I once deleted a whole wedding film by accident.')!;
    const energy = (a: number, b: number) => (a >= loud - 1 && b <= loud + 30000 ? 3 : 1);
    const opts = { count: 3, minMs: 15000, maxMs: 30000 };
    const quiet = findMoments(talk(words, end), opts);
    const ms = findMoments(talk(words, end), opts, energy);
    const m = ms.find((x) => x.start === loud)!;
    expect(m.reasons).toContain('Louder, more energy');
    expect(m.score).toBeGreaterThan(quiet.find((x) => x.start === loud)!.score);
  });

  it('builds a vertical short in sync with the source', () => {
    const [m] = findMoments(p, { count: 1, minMs: 15000, maxMs: 30000 });
    const s = buildShort(p, m, { width: 1080, height: 1920 }, { id: 'prj_short', name: 'Short 1' });
    expect(s.id).toBe('prj_short');
    expect(s.canvas).toMatchObject({ width: 1080, height: 1920, fps: 30 });
    expect(projectDuration(s)).toBe(m.end - m.start + 400);
    // the video fills the vertical frame
    const v = mainTrack(s).clips[0];
    expect(v.transform.scale).toBeCloseTo((1920 / 1080) / (1080 / 1920));
    expect(v.inMs).toBe(m.start - 150);
    // the words are the moment's words, at the same source moment as before
    const said = transcriptWords(s);
    expect(said[0].text).toBe('Why');
    expect(said[0].start).toBe(150);
    expect(said.map((w) => w.text).join(' ')).toBe(transcriptWords(p).filter((w) => w.start >= m.start && w.end <= m.end).map((w) => w.text).join(' '));
    // captions restyled for short-form, music trimmed with the cut
    const cap = s.tracks.find((t) => t.captions)!;
    expect(cap.captionWords).toBe(3);
    expect(cap.clips[0].transform.y).toBe(Math.round(0.22 * 1920));
    const music = s.tracks.find((t) => t.kind === 'audio')!.clips[0];
    expect(music.inMs).toBe(m.start - 150);
    expect(music.durationMs).toBe(projectDuration(s));
    // the source is untouched
    expect(projectDuration(p)).toBe(end);
  });

  it('carries the laughter into the short', () => {
    const funny = findMoments(p, { count: 3, minMs: 15000, maxMs: 30000 }).find((m) => m.reasons.includes('Laughter'))!;
    const s = buildShort(p, funny, { width: 1080, height: 1920 }, { id: 'x', name: 'x' });
    expect(s.soundEvents).toEqual([{ start: story + 2400 - (funny.start - 150), end: story + 3400 - (funny.start - 150), kind: 'laugh' }]);
  });

  it('explains when the video is too short', () => {
    const tiny = talk(speak([{ text: 'Hello there everyone.' }]).words, 5000);
    expect(() => findMoments(tiny, { count: 3, minMs: 15000, maxMs: 30000 })).toThrow(/pick a shorter length/);
    expect(() => findMoments(newProject({ name: 'x', width: 10, height: 10, fps: 30 }), { count: 1, minMs: 1, maxMs: 2 })).toThrow(/captions/);
  });
});
