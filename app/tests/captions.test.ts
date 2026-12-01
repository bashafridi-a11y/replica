import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { activeWord, buildLines, captionStyle, lineToClip, parsePocketsphinx, parseSrt, parseWhisperJson, toSrt, wordsFor } from '../shared/captions';
import { describeFrame, frameLayers } from '../shared/frame';
import { applyTemplate, BUILT_IN_TEMPLATES, projectToTemplate } from '../shared/templates';
import { addAssets, clipFromAsset, mainTrack, newProject, placeClips, validateProject } from '../shared/timeline';
import type { MediaAsset } from '../shared/types';

const fx = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

describe('engine output parsing', () => {
  it('whisper.cpp full JSON: joins sub-word tokens, keeps punctuation, drops special tokens', () => {
    const w = parseWhisperJson(JSON.parse(fx('whisper-full.json')), 1000);
    expect(w.map((x) => x.text)).toEqual(['Hello', 'world,', 'this', 'is', 'a', 'test.', 'Captions', 'work', 'offline.']);
    expect(w[0]).toMatchObject({ start: 1300, end: 1700 });
    expect(w[5]).toMatchObject({ start: 2750, end: 3300 }); // "te" + "st" + "."
  });
  it('pocketsphinx JSON lines: drops silences and pronunciation variants', () => {
    const w = parsePocketsphinx(fx('pocketsphinx.jsonl'));
    expect(w.map((x) => x.text)).toEqual(['hello', 'world', 'this', 'is', 'a', 'test', 'captions', 'work', 'offline']);
    expect(w[1].start).toBe(700);
    expect(w[1].end).toBeCloseTo(1150);
  });
});

describe('caption lines', () => {
  const words = parseWhisperJson(JSON.parse(fx('whisper-full.json')));
  it('break at sentence ends, pauses and length, never overlap', () => {
    const lines = buildLines(words);
    expect(lines.map((l) => l.text)).toEqual(['Hello world, this is a test.', 'Captions work offline.']);
    const long = buildLines(words, { maxChars: 12 });
    expect(long.every((l) => l.text.length <= 12 || !l.text.includes(' '))).toBe(true);
    for (let i = 1; i < long.length; i++) expect(long[i].start).toBeGreaterThanOrEqual(long[i - 1].end);
  });
  it('word timings follow the clip; edits that change the word count spread them evenly', () => {
    const [l] = buildLines(words);
    const c = lineToClip(l, captionStyle('karaoke'));
    expect(c.startMs).toBe(300);
    expect(activeWord(c, 0)).toBe(0);
    expect(activeWord(c, 1250)).toBe(3); // "this" at 1300..1500 -> 1000..1200 local; 1250 is "is"
    c.text!.content = 'Hello there';
    expect(wordsFor(c).map((w) => [w.t0, w.text])).toEqual([[0, 'Hello'], [1000, 'there']]);
    expect(c.text!.highlight).toBeTruthy();
  });
  it('the highlighted word reaches the frame description', () => {
    let p = newProject({ name: 'c', width: 1080, height: 1920, fps: 30 });
    const c = lineToClip(buildLines(words)[0], captionStyle('karaoke'));
    p = placeClips(p, [c], c.startMs);
    expect(frameLayers(describeFrame(p, 1600)).find((x) => x.kind === "text")!.activeWord).toBe(3); // "is" (1500..1650)
  });
  it('SRT round trip', () => {
    const clips = buildLines(words).map((l) => lineToClip(l, captionStyle('classic')));
    const srt = toSrt(clips);
    expect(srt).toContain('00:00:00,300 --> 00:00:02,300');
    const back = parseSrt(srt);
    expect(back.map((l) => [l.start, l.end, l.text])).toEqual(clips.map((c) => [c.startMs, c.startMs + c.durationMs, c.text!.content]));
    expect(() => parseSrt('nothing here')).toThrow();
    expect(parseSrt('1\r\n00:00:01.5 --> 00:00:02,000\r\n<i>hi</i>\r\n')[0]).toMatchObject({ start: 1500, text: 'hi' });
  });
});

describe('templates', () => {
  const media = (id: string, kind: 'video' | 'image', w = 1920, h = 1080): MediaAsset => ({
    id, kind, path: `/m/${id}`, name: id, durationMs: kind === 'video' ? 10000 : 0, width: w, height: h, fps: 30, hasAudio: false, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok',
  });
  it('every built-in template fills its slots and produces a valid project', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      const base = newProject({ name: 'x', width: t.width, height: t.height, fps: 30 });
      const p = validateProject(applyTemplate(t, base, [media('a', 'video'), media('b', 'image')]));
      const refs = p.tracks.flatMap((tr) => tr.clips).filter((c) => c.kind === 'media').map((c) => c.assetId);
      expect(refs.length).toBeGreaterThan(0);
      expect(refs.every((r) => r === 'a' || r === 'b')).toBe(true);
      expect(p.canvas).toMatchObject({ width: t.width, height: t.height });
    }
  });
  it('split-screen slots cover exactly their half of the frame', () => {
    const t = BUILT_IN_TEMPLATES.find((x) => x.name === 'Before / After')!;
    const p = applyTemplate(t, newProject({ name: 'x', width: 1080, height: 1920, fps: 30 }), [media('a', 'video'), media('b', 'video', 1280, 720)]);
    for (const l of frameLayers(describeFrame(p, 100)).filter((x) => x.kind === 'media')) {
      const sw = l.srcW * l.crop.w;
      const sh = l.srcH * l.crop.h;
      const fit = Math.min(1080 / sw, 1920 / sh);
      expect(Math.round(sw * fit * l.scale)).toBe(1080);
      expect(Math.round(sh * fit * l.scale)).toBe(960);
      expect([480, 1440]).toContain(Math.round(l.cy));
    }
  });
  it('a project becomes a template and back', () => {
    let p = newProject({ name: 'mine', width: 1920, height: 1080, fps: 30 });
    p = addAssets(p, [media('a', 'video'), media('b', 'image')]);
    p = placeClips(p, [clipFromAsset(p.assets[0]), clipFromAsset(p.assets[1])], 0);
    const t = projectToTemplate(p, 'Mine');
    expect(t.slots.map((s) => s.kind)).toEqual(['video', 'image']);
    expect(t.project.assets).toHaveLength(0);
    const again = applyTemplate(t, newProject({ name: 'y', width: 1920, height: 1080, fps: 30 }), [media('c', 'video'), media('d', 'image')]);
    expect(mainTrack(again).clips.map((c) => c.assetId)).toEqual(['c', 'd']);
  });
});

describe('accents and scripts survive', () => {
  it('whisper tokens that split a character never leak "\\uFFFD" into captions', () => {
    const w = parseWhisperJson(JSON.parse(fx('whisper-split-utf8.json')));
    expect(w.map((x) => x.text)).toEqual(['Café', 'in', 'São', 'Paulo,', 'naïve?']);
    expect(w[0]).toMatchObject({ start: 100, end: 500 });
    expect(w.some((x) => x.text.includes('�'))).toBe(false);
  });
  it('SRT keeps every script byte for byte', () => {
    const text = 'Đà Nẵng · São Paulo · naïve\nمرحبا بالعالم · שלום · नमस्ते · สวัสดี · 日本語 · 안녕하세요 · 你好';
    const [l] = parseSrt(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`);
    expect(l.text).toBe(text);
    const clip = lineToClip(l, captionStyle('classic'));
    expect(parseSrt(toSrt([clip]))[0].text).toBe(text);
  });
  it('pocketsphinx output without word timings still gives words, spread over the utterance', () => {
    const w = parsePocketsphinx('{"b":1.0,"d":2.0,"p":0.9,"t":"hello big world"}\n{"b":4.0,"d":0.5,"p":1,"t":""}');
    expect(w.map((x) => x.text)).toEqual(['hello', 'big', 'world']);
    expect(w[0].start).toBeCloseTo(1000);
    expect(w[2].end).toBeCloseTo(3000);
  });
  it('real pocketsphinx 5 output (from CI): markers and pronunciation variants dropped, timings kept', () => {
    const w = parsePocketsphinx(fx('pocketsphinx-v5-ci.jsonl'));
    expect(w.map((x) => x.text)).toEqual(["we'll", 'see', 'that', 'on', 'the', 'top']);
    expect(w[0].start).toBeCloseTo(390);
    expect(w[5].end).toBeCloseTo(2010);
  });
});

describe('short-form caption styles', () => {
  it('re-splits lines into N words, keeping every word and its timing', async () => {
    const { buildLines, captionStyle, lineToClip, rechunkCaptions, wordsFor, CAPTION_STYLES } = await import('../shared/captions');
    const words = 'this is how you edit a video in one click'.split(' ').map((t, i) => ({ text: t, start: i * 300, end: i * 300 + 250 }));
    const clips = buildLines(words).map((l) => lineToClip(l, captionStyle('classic')));
    const three = rechunkCaptions(clips, captionStyle('punch'), 3);
    expect(three.map((c) => c.text!.content)).toEqual(['this is how', 'you edit a', 'video in one', 'click']);
    const back = three.flatMap((c) => wordsFor(c).map((w) => [w.text, c.startMs + w.t0, c.startMs + w.t1]));
    expect(back).toEqual(words.map((w) => [w.text, w.start, w.end]));
    expect(rechunkCaptions(three, captionStyle('classic')).map((c) => c.text!.content).join(' ')).toBe(words.map((w) => w.text).join(' '));
    // the short-form presets keep clear of the apps' bottom text (y is from the centre, as a fraction of height)
    for (const s of CAPTION_STYLES.filter((x) => x.words)) expect(s.y).toBeLessThanOrEqual(0.2);
  });
});
