import { describe, expect, it } from 'vitest';
import { addKeywords, allKeywords, deleteBin, moveToBin, newBin, parseKeywords, removeKeyword, searchLibrary, setRating, soloProject } from '../shared/library';
import type { MediaAsset, Project } from '../shared/types';

const asset = (id: string, name: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id, name, kind: 'video', path: `/m/${name}`, durationMs: 10_000, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok', ...extra,
});
const proj = (assets: MediaAsset[]): Project => ({ version: 2, id: 'p', name: 'p', createdAt: '', updatedAt: '', canvas: { width: 1920, height: 1080, fps: 30, background: '#000' }, assets, tracks: [] } as unknown as Project);

const A = [
  asset('a', 'Beach drone.mp4', { keywords: ['Drone', 'summer'], rating: 4 }),
  asset('b', 'Interview Ana.mov', { speech: [{ start: 1000, end: 3000, text: 'We opened the café in 2019.' }, { start: 3000, end: 6000, text: 'The first winter was hard.' }] }),
  asset('c', 'B-roll street.mp4', { keywords: ['city'], rating: 2, bin: 'bin1' }),
];

describe('library search', () => {
  it('finds by name, keyword and what is said, ignoring case and accents', () => {
    expect(searchLibrary(A, { query: 'beach' }).map((h) => h.asset.id)).toEqual(['a']);
    expect(searchLibrary(A, { query: 'DRONE summer' }).map((h) => h.asset.id)).toEqual(['a']);
    const cafe = searchLibrary(A, { query: 'cafe' });
    expect(cafe.map((h) => h.asset.id)).toEqual(['b']);
    expect(cafe[0].speech).toEqual([{ ms: 1000, text: 'We opened the café in 2019.' }]);
    // a phrase points to the line that says it
    expect(searchLibrary(A, { query: 'first winter' })[0].speech.map((s) => s.ms)).toEqual([3000]);
    // a name match shows no speech moments
    expect(searchLibrary(A, { query: 'interview' })[0].speech).toEqual([]);
    expect(searchLibrary(A, { query: 'nothing like this' })).toEqual([]);
  });

  it('filters by bin, rating and keyword', () => {
    expect(searchLibrary(A, {}).length).toBe(3);
    expect(searchLibrary(A, { bin: 'bin1' }).map((h) => h.asset.id)).toEqual(['c']);
    expect(searchLibrary(A, { bin: '' }).map((h) => h.asset.id)).toEqual(['a', 'b']);
    expect(searchLibrary(A, { minRating: 3 }).map((h) => h.asset.id)).toEqual(['a']);
    expect(searchLibrary(A, { keyword: 'drone' }).map((h) => h.asset.id)).toEqual(['a']);
  });
});

describe('library edits', () => {
  it('bins: make, move into, delete (media go back to the top)', () => {
    const { project, binId } = newBin(proj(A), 'Selects');
    expect(project.bins).toEqual([{ id: binId, name: 'Selects' }]);
    const moved = moveToBin(project, ['a', 'b'], binId);
    expect(moved.assets.filter((a) => a.bin === binId).length).toBe(2);
    const out = moveToBin(moved, ['a'], null);
    expect('bin' in out.assets[0]).toBe(false);
    const del = deleteBin(moved, binId);
    expect(del.bins).toEqual([]);
    expect(del.assets.map((a) => a.bin)).toEqual([undefined, undefined, 'bin1']);
  });

  it('keywords and ratings', () => {
    expect(parseKeywords(' beach,Beach ; drone\n , ')).toEqual(['beach', 'drone']);
    let p = addKeywords(proj(A), ['a', 'c'], ['City', 'night']);
    expect(p.assets[0].keywords).toEqual(['Drone', 'summer', 'City', 'night']);
    expect(p.assets[2].keywords).toEqual(['city', 'night']);
    expect(allKeywords(p.assets).slice(0, 2).map((k) => k.toLowerCase()).sort()).toEqual(['city', 'night']);
    p = removeKeyword(p, ['c'], 'CITY');
    expect(p.assets[2].keywords).toEqual(['night']);
    p = setRating(p, ['b'], 5);
    expect(p.assets[1].rating).toBe(5);
    p = setRating(p, ['b'], 0);
    expect('rating' in p.assets[1]).toBe(false);
  });

  it('a one-clip project plays the asset from 0 ms', () => {
    const s = soloProject(proj(A), A[1]);
    expect(s.tracks.length).toBe(1);
    expect(s.tracks[0].clips[0]).toMatchObject({ assetId: 'b', startMs: 0, inMs: 0, durationMs: 10_000 });
  });
});
