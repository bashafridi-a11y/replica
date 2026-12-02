import { describe, expect, it } from 'vitest';
import { aiUses, disclosureMetadata } from '../shared/disclosure';
import { baseClip } from '../shared/timeline';
import type { Clip, MediaAsset, Project } from '../shared/types';

const a = (id: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({ id, kind: 'video', path: `/${id}`, name: id, durationMs: 5000, width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok', ...extra });
const proj = (assets: MediaAsset[], clips: Clip[], muted = false): Project => ({ version: 2, id: 'p', name: 'p', createdAt: '', updatedAt: '', canvas: { width: 1920, height: 1080, fps: 30, background: '#000' }, assets, tracks: [{ id: 't', kind: 'main', locked: false, muted, hidden: false, clips }] } as unknown as Project);

describe('AI disclosure', () => {
  it('nothing to say when no AI was used', () => {
    expect(aiUses(proj([a('v')], [baseClip({ kind: 'media', assetId: 'v', durationMs: 1000 })]))).toEqual([]);
    expect(disclosureMetadata(proj([], []))).toEqual([]);
  });
  it('names synthetic voices and AI edits; a recorded voice-over is not synthetic', () => {
    const voice = a('tts', { kind: 'audio', hasVideo: false, generated: 'voice', synthetic: true });
    const rec = a('rec', { kind: 'audio', hasVideo: false, generated: 'voice' });
    const clips = [
      baseClip({ kind: 'media', assetId: 'rec', durationMs: 1000 }),
      { ...baseClip({ kind: 'media', assetId: 'v', durationMs: 1000 }), retouch: { smooth: 0.5, slimFace: 0, eyes: 0, whiten: 0 }, removeBg: true } as Clip,
    ];
    expect(aiUses(proj([voice, rec, a('v')], clips)).sort()).toEqual(['background-removal', 'face-retouch']);
    const withTts = proj([voice, a('v')], [baseClip({ kind: 'media', assetId: 'tts', durationMs: 1000 })]);
    expect(aiUses(withTts)).toEqual(['synthetic-voice']);
    const md = disclosureMetadata(withTts);
    expect(md).toContain('ai_content=synthetic-voice');
    expect(md.join(' ')).toContain('synthetic (text-to-speech) voice');
    // a muted synthetic voice isn't heard, so it isn't disclosed
    expect(aiUses(proj([voice], [baseClip({ kind: 'media', assetId: 'tts', durationMs: 1000 })], true))).toEqual([]);
  });
});
