import { describe, expect, it } from 'vitest';
import { chapters, ffmetadata, youtubeChapters } from '../shared/chapters';
import { newProject, validateProject } from '../shared/timeline';
import { rippleDeleteRange } from '../shared/transcript';

const proj = (markers: { t: number; name?: string }[]) => ({ ...newProject({ name: 'c', width: 1920, height: 1080, fps: 30 }), markers });

describe('chapters', () => {
  it('named markers become chapters; an opening before the first is added', () => {
    expect(chapters(proj([{ t: 15000, name: 'Setup' }, { t: 5000 }, { t: 40000, name: 'Result ' }]), 60000)).toEqual([
      { start: 0, end: 15000, title: 'Intro' },
      { start: 15000, end: 40000, title: 'Setup' },
      { start: 40000, end: 60000, title: 'Result' },
    ]);
    expect(chapters(proj([{ t: 1000 }]), 5000)).toEqual([]);
  });

  it('YouTube text and its rules', () => {
    const ok = youtubeChapters(chapters(proj([{ t: 0, name: 'A' }, { t: 61000, name: 'B' }, { t: 3725000, name: 'C' }]), 3800000));
    expect(ok.text).toBe('0:00 A\n1:01 B\n1:02:05 C');
    expect(ok.problem).toBeNull();
    expect(youtubeChapters(chapters(proj([{ t: 0, name: 'A' }, { t: 20000, name: 'B' }]), 60000)).problem).toMatch(/at least 3/);
    expect(youtubeChapters(chapters(proj([{ t: 0, name: 'A' }, { t: 5000, name: 'B' }, { t: 30000, name: 'C' }]), 60000)).problem).toMatch(/10 seconds/);
  });

  it('ffmpeg metadata, with special characters escaped', () => {
    expect(ffmetadata([{ start: 0, end: 5000, title: 'Q&A = fun; #1' }])).toBe(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Q&A \\= fun\\; \\#1\n');
  });

  it('old projects with plain marker times still open', () => {
    const p = validateProject({ ...newProject({ name: 'o', width: 10, height: 10, fps: 30 }), markers: [1000, 2500] });
    expect(p.markers).toEqual([{ t: 1000 }, { t: 2500 }]);
  });

  it('markers keep their names when cuts move them', () => {
    const p = rippleDeleteRange(proj([{ t: 1000, name: 'A' }, { t: 5000, name: 'B' }, { t: 2500 }]), 2000, 3000);
    expect(p.markers).toEqual([{ t: 1000, name: 'A' }, { t: 4000, name: 'B' }]);
  });
});
