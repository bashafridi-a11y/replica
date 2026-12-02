import { describe, expect, it } from 'vitest';
import { checkVideo, composeText, parseHashtags, PLATFORMS } from '../shared/share';

const P = (id: string) => PLATFORMS.find((p) => p.id === id)!;
const v = (w: number, h: number, sec: number, mb: number) => ({ width: w, height: h, durationMs: sec * 1000, sizeBytes: mb * 1e6 });

describe('share checks', () => {
  it('passes a vertical short for Reels and flags a landscape one', () => {
    expect(checkVideo(P('reels'), v(1080, 1920, 45, 30)).every((c) => c.ok)).toBe(true);
    const bad = checkVideo(P('reels'), v(1920, 1080, 45, 30));
    expect(bad[0]).toMatchObject({ ok: false });
    expect(bad[0].text).toContain('vertical');
  });
  it('flags length and size over the limit, failures first', () => {
    const c = checkVideo(P('x'), v(1920, 1080, 200, 900));
    expect(c.filter((x) => !x.ok).length).toBe(2);
    expect(c[0].ok).toBe(false);
    expect(c.find((x) => !x.ok && x.text.startsWith('Too long'))!.vars).toMatchObject({ len: '3:20', max: '2:20' });
  });
  it('YouTube takes any shape', () => {
    expect(checkVideo(P('youtube'), v(1920, 1080, 600, 500)).every((x) => x.ok)).toBe(true);
  });
});

describe('share text', () => {
  it('cleans hashtags', () => {
    expect(parseHashtags('#Travel, food  trip #travel #café!')).toEqual(['#Travel', '#food', '#trip', '#café']);
  });
  it('YouTube: title apart, description with chapters and hashtags', () => {
    const r = composeText(P('youtube'), { title: 'My trip', description: 'Three days in the hills.', hashtags: ['#travel'], chapters: '0:00 Intro\n1:10 Day one' });
    expect(r.title).toBe('My trip');
    expect(r.text).toBe('Three days in the hills.\n\n0:00 Intro\n1:10 Day one\n\n#travel');
    expect(r.cut).toBe(false);
  });
  it('captions are cut to the limit at a word, and say so', () => {
    const long = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ');
    const r = composeText(P('x'), { title: 'Title', description: long, hashtags: ['#a'] });
    expect(r.text.length).toBeLessThanOrEqual(280);
    expect(r.text.endsWith('…')).toBe(true);
    expect(r.cut).toBe(true);
    expect(r.title).toBeUndefined();
  });
  it('Reels keeps at most 30 hashtags', () => {
    const tags = Array.from({ length: 40 }, (_, i) => `#t${i}`);
    expect(composeText(P('reels'), { title: '', description: '', hashtags: tags }).text.split(' ').length).toBe(30);
  });
});
