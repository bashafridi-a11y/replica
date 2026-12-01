import { describe, expect, it } from 'vitest';
import { buildLines, captionStyle, lineToClip } from '../shared/captions';
import { cutRanges, isFiller, pauseRanges, rangesForWords, rippleDeleteRange, transcriptWords } from '../shared/transcript';
import { addAssets, baseClip, clipFromAsset, finalize, mainTrack, newProject, newTrack, placeClips, projectDuration, splitAt } from '../shared/timeline';
import type { MediaAsset, Project } from '../shared/types';

const vid = (id: string, ms: number): MediaAsset => ({ id, kind: 'video', path: `/m/${id}`, name: id, durationMs: ms, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok' });
const aud = (id: string, ms: number): MediaAsset => ({ ...vid(id, ms), kind: 'audio', hasVideo: false });

/** A 10s talking-head clip with captions: "so um this is great" ... "and uh we ship it" */
function talk(): Project {
  let p = newProject({ name: 't', width: 1080, height: 1920, fps: 30 });
  p = addAssets(p, [vid('v', 10000), aud('m', 20000)]);
  p = placeClips(p, [clipFromAsset(p.assets[0])], 0);
  p = placeClips(p, [clipFromAsset(p.assets[1])], 0); // music under everything
  const words = [
    ['so', 500, 700], ['um', 900, 1300], ['this', 1400, 1600], ['is', 1600, 1750], ['great.', 1750, 2200],
    ['and', 5000, 5200], ['uh', 5300, 5700], ['we', 5800, 5950], ['ship', 5950, 6200], ['it.', 6200, 6500],
  ].map(([text, start, end]) => ({ text: text as string, start: start as number, end: end as number }));
  const clips = buildLines(words).map((l) => lineToClip(l, captionStyle('classic')));
  p = finalize({ ...p, tracks: [...p.tracks, { ...newTrack('text'), captions: true, clips }] });
  const title = baseClip({ kind: 'text', durationMs: 3000, startMs: 6000, text: { ...captionStyle('bold'), content: 'TITLE' } });
  return placeClips(p, [title], 6000);
}

describe('edit by transcript', () => {
  it('lists words in time order and spots fillers', () => {
    const w = transcriptWords(talk());
    expect(w.map((x) => x.text).join(' ')).toBe('so um this is great. and uh we ship it.');
    expect(w.filter(isFiller).map((x) => x.text)).toEqual(['um', 'uh']);
  });

  it('deleting words cuts the video, shifts every track and rewrites the captions', () => {
    const p = talk();
    const w = transcriptWords(p);
    const sel = new Set(w.filter(isFiller).map((x) => x.id));
    const ranges = rangesForWords(w, sel);
    expect(ranges).toEqual([[900, 1400], [5300, 5800]]); // each filler plus the pause after it
    const q = cutRanges(p, ranges);
    expect(projectDuration(q)).toBe(projectDuration(p) - 1000);
    // main video: three pieces, contiguous, source continues across each cut
    const m = mainTrack(q).clips;
    expect(m.map((c) => [c.startMs, c.inMs, c.durationMs])).toEqual([[0, 0, 900], [900, 1400, 3900], [4800, 5800, 4200]]);
    // captions lost exactly the filler words and stay aligned with the picture
    const after = transcriptWords(q);
    expect(after.map((x) => x.text).join(' ')).toBe('so this is great. and we ship it.');
    expect(after.find((x) => x.text === 'this')!.start).toBe(900);
    expect(after.find((x) => x.text === 'we')!.start).toBe(5800 - 1000);
    // music is cut the same way; the title after the cut moved back by 1s
    const music = q.tracks.find((t) => t.kind === 'audio')!.clips;
    expect(music.map((c) => [c.startMs, c.inMs])).toEqual([[0, 0], [900, 1400], [4800, 5800]]);
    const title = q.tracks.find((t) => t.kind === 'text' && !t.captions)!.clips[0];
    expect(title.startMs).toBe(5000);
  });

  it('removes long pauses but keeps some air', () => {
    const p = talk();
    const r = pauseRanges(transcriptWords(p));
    expect(r).toEqual([[2350, 4850]]);
    const q = cutRanges(p, r);
    expect(projectDuration(q)).toBe(projectDuration(p) - 2500);
    expect(transcriptWords(q).find((x) => x.text === 'and')!.start).toBe(2500);
  });

  it('a cut that swallows a whole caption line removes the line', () => {
    const p = talk();
    const q = rippleDeleteRange(p, 4900, 6600);
    expect(transcriptWords(q).map((x) => x.text).join(' ')).toBe('so um this is great.');
  });
});

describe('cuts near a clip edge stay in sync', () => {
  it('a cut ending within 50 ms of a main clip edge removes the same time from video and captions', () => {
    let p = talk();
    // split the video at 3000, then cut [2000, 2960): 40 ms short of that edge
    p = splitAt(p, 3000, [mainTrack(p).clips[0].id]).project;
    const q = rippleDeleteRange(p, 2000, 2960);
    const removedMain = projectDuration(p) - projectDuration(q);
    // video and captions shift by the same amount: the word after the cut still sits over the same source frame
    const m = mainTrack(q).clips;
    const word = transcriptWords(q).find((w) => w.text === 'and')!;
    const c = m.find((x) => word.start >= x.startMs && word.start < x.startMs + x.durationMs)!;
    expect(c.inMs + (word.start - c.startMs)).toBe(5000);
    expect(removedMain).toBe(1000); // snapped to the edge at 3000
  });
});
