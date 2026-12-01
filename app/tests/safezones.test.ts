import { describe, expect, it } from 'vitest';
import { captionStyle, CAPTION_STYLES, presetLayout } from '../shared/captions';
import { coveredText, SAFE_ZONES } from '../shared/safezones';
import { baseClip, finalize, newProject, newTrack } from '../shared/timeline';
import type { Project } from '../shared/types';

function withText(y: number, style = 'punch', content = 'THIS IS HOW', x = 0): Project {
  const p = newProject({ name: 't', width: 1080, height: 1920, fps: 30 });
  const c = baseClip({ kind: 'text', durationMs: 2000, text: { ...captionStyle(style), content } });
  c.transform.y = y * 1920;
  c.transform.x = x;
  return finalize({ ...p, tracks: [...p.tracks, { ...newTrack('text'), clips: [c] }] });
}

describe('safe zones', () => {
  it('flags text under the bottom caption area and the top bar', () => {
    const tiktok = SAFE_ZONES.find((z) => z.id === 'tiktok')!;
    expect(coveredText(withText(0.36, 'classic'), tiktok)[0]?.where).toBe('bottom');
    expect(coveredText(withText(-0.45), tiktok)[0]?.where).toBe('top');
    expect(coveredText(withText(0, 'punch', 'HI', 470), tiktok)[0]?.where).toBe('right');
    expect(coveredText(withText(0), tiktok)).toEqual([]);
  });
  it('every short-form caption preset is clear on all three apps', () => {
    for (const s of CAPTION_STYLES.filter((x) => x.words)) {
      const lay = presetLayout(s, { width: 1080, height: 1920 });
      // a long 3-word line: shrinks to maxWidth, so it still fits
      const p = withText(s.y, s.id, s.words === 1 ? 'EVERYTHING' : 'EVERYTHING YOU NEED', lay.x);
      p.tracks.find((t) => t.kind === 'text')!.clips[0].text!.maxWidth = lay.maxWidth;
      for (const z of SAFE_ZONES) expect(coveredText(p, z)).toEqual([]);
    }
  });
});
