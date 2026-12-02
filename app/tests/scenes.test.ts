import { describe, expect, it } from 'vitest';
import { clipTimeAt, parseSceneTimes, sceneCuts } from '../shared/scenes';
import { baseClip } from '../shared/timeline';

const clip = (o: Partial<ReturnType<typeof baseClip>> = {}) => ({ ...baseClip({ kind: 'media', assetId: 'v', durationMs: 10000 }), ...o });

describe('scene cuts', () => {
  it('maps shot changes in the source onto the clip', () => {
    expect(sceneCuts(clip(), [2000, 5000, 8000])).toEqual([2000, 5000, 8000]);
  });

  it('follows the trim and the speed', () => {
    // starts 3 s into the video, plays at 2x: source 5 s shows at 1 s
    const c = clip({ inMs: 3000, durationMs: 4000, speed: { rate: 2 } as never });
    expect(sceneCuts(c, [2000, 5000, 9000, 12000])).toEqual([1000, 3000]);
  });

  it('follows a speed curve', () => {
    const c = clip({ durationMs: 10000, speed: { rate: 1, curve: { name: 'x', points: [{ x: 0, y: 0.5 }, { x: 1, y: 1.5 }] } } as never });
    const t = clipTimeAt(c, 4000);
    expect(t).toBeGreaterThan(4000); // slow at the start: the 4 s mark comes later
  });

  it('skips changes too close to an edge or to each other, and reversed clips', () => {
    expect(sceneCuts(clip(), [100, 2000, 2200, 9900])).toEqual([2000]);
    expect(sceneCuts(clip({ reversed: true }), [2000])).toEqual([]);
  });

  it('reads ffmpeg metadata output', () => {
    const out = 'frame:0    pts:60     pts_time:2.002\nlavfi.scene_score=0.912\nframe:1    pts:150    pts_time:5\nlavfi.scene_score=0.7\n';
    expect(parseSceneTimes(out)).toEqual([2002, 5000]);
  });
});
