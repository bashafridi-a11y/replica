import { describe, expect, it } from 'vitest';
import { propAt } from '../shared/anim';
import { addPunchIns, autoEdit, retakeWords, sentences } from '../shared/autoedit';
import { buildLines, captionStyle, lineToClip } from '../shared/captions';
import { addAssets, clipFromAsset, finalize, mainTrack, newProject, newTrack, placeClips, projectDuration } from '../shared/timeline';
import { transcriptWords } from '../shared/transcript';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });

/** A talking clip with captions built from [word, start, end] (ms). */
function talk(words: [string, number, number][], ms = 20000): Project {
  let p = newProject({ name: 't', width: 1080, height: 1920, fps: 30 });
  p = addAssets(p, [vid('v', ms)]);
  p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
  const clips = buildLines(words.map(([text, start, end]) => ({ text, start, end }))).map((l) => lineToClip(l, captionStyle('classic')));
  return finalize({ ...p, tracks: [...p.tracks, { ...newTrack('text'), captions: true, clips }] });
}
const said = (p: Project) => transcriptWords(p).map((w) => w.text).join(' ');

// "So today I want, so today I want to show you um the the new editor. It is fast. [long pause] It is fast and free."
const SCRIPT: [string, number, number][] = [
  ['So', 0, 200], ['today', 200, 500], ['I', 500, 600], ['want,', 600, 900],
  ['so', 1500, 1700], ['today', 1700, 2000], ['I', 2000, 2100], ['want', 2100, 2400], ['to', 2400, 2500], ['show', 2500, 2800], ['you', 2800, 3000],
  ['um', 3200, 3600], ['the', 3700, 3850], ['the', 3900, 4050], ['new', 4100, 4400], ['editor.', 4400, 5000],
  ['It', 5200, 5400], ['is', 5400, 5550], ['fast.', 5550, 6000],
  ['It', 9000, 9200], ['is', 9200, 9350], ['fast', 9350, 9700], ['and', 9700, 9900], ['free.', 9900, 10400],
];

describe('auto-edit a talking video', () => {
  it('splits sentences at punctuation and long gaps', () => {
    const s = sentences(transcriptWords(talk(SCRIPT)));
    expect(s.map((x) => x.map((w) => w.text).join(' '))).toEqual([
      'So today I want, so today I want to show you um the the new editor.',
      'It is fast.',
      'It is fast and free.',
    ]);
  });

  it('finds stutters and abandoned takes, keeping the last take', () => {
    const w = transcriptWords(talk(SCRIPT));
    const cut = retakeWords(w);
    const kept = w.filter((x) => !cut.has(x.id)).map((x) => x.text).join(' ');
    // "So today I want," repeated -> first copy cut; "the the" -> one cut; "It is fast." abandoned for "It is fast and free."
    expect(kept).toBe('so today I want to show you um the new editor. It is fast and free.');
  });

  it('keeps intended repeats', () => {
    const w = transcriptWords(talk([['it', 0, 200], ['was', 200, 400], ['very', 400, 600], ['very', 600, 800], ['good.', 800, 1200]]));
    expect(retakeWords(w).size).toBe(0);
  });

  it('cuts fillers, retakes and pauses; captions stay in sync; zooms on alternate sentences', () => {
    const p = talk(SCRIPT, 12000);
    const { project: q, report } = autoEdit(p);
    expect(said(q)).toBe('so today I want to show you the new editor. It is fast and free.');
    expect(report.fillers).toBe(1);
    expect(report.retakes).toBe(4 + 1 + 3); // "So today I want," + "the" + "It is fast."
    expect(report.removedMs).toBe(projectDuration(p) - projectDuration(q));
    expect(report.removedMs).toBeGreaterThan(4000);
    // every remaining caption word still sits over the same source moment: map back through the main clips
    const main = mainTrack(q).clips;
    const src = (t: number) => {
      const c = main.find((x) => t >= x.startMs && t < x.startMs + x.durationMs)!;
      return c.inMs + (t - c.startMs);
    };
    const orig = new Map(transcriptWords(p).map((w) => [w.text + '@' + w.start, w.start]));
    for (const w of transcriptWords(q)) {
      const s = src(w.start + 1) - 1;
      expect([...orig.values()]).toContain(s);
    }
    // two sentences left -> the second one is punched in
    expect(report.zooms).toBeGreaterThanOrEqual(1);
    const second = transcriptWords(q).find((w) => w.text === 'It')!;
    const c = main.find((x) => second.start >= x.startMs && second.start < x.startMs + x.durationMs)!;
    expect(propAt(c, 'scale', second.start - c.startMs + 10)).toBeCloseTo(1.12);
    const first = main[0];
    expect(propAt(first, 'scale', 10)).toBe(1);
  });

  it('each option can be switched off', () => {
    const p = talk(SCRIPT, 12000);
    const none = autoEdit(p, { fillers: false, retakes: false, pauses: false, zooms: false });
    expect(said(none.project)).toBe(said(p));
    expect(none.report.removedMs).toBe(0);
    const onlyFillers = autoEdit(p, { fillers: true, retakes: false, pauses: false, zooms: false });
    expect(said(onlyFillers.project)).not.toContain('um');
    expect(said(onlyFillers.project)).toContain('So today I want,');
  });

  it('needs captions', () => {
    let p = newProject({ name: 't', width: 1080, height: 1920, fps: 30 });
    p = addAssets(p, [vid('v', 5000)]);
    p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
    expect(() => autoEdit(p)).toThrow(/captions/);
  });

  it('leaves clips the user animated alone', () => {
    const p = talk(SCRIPT, 12000);
    const m = mainTrack(p).clips[0];
    m.keyframes = { scale: [{ t: 0, v: 1.5, ease: 'linear' }] };
    expect(addPunchIns(p, 1.12).zooms).toBe(0);
  });
});

describe('punch-ins without punctuation', () => {
  it('uses the trimmed pauses as sentence breaks (the basic engine gives no punctuation)', () => {
    const plain = SCRIPT.map(([t, a, b]) => [t.replace(/[.,!?]/g, ''), a, b] as [string, number, number]);
    const { report } = autoEdit(talk(plain, 12000));
    expect(report.zooms).toBeGreaterThanOrEqual(1);
  });
});
