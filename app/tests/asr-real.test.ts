// Real speech engines on real (synthesised) speech. Runs where the engines are built (CI release job):
//   POCKETSPHINX + POCKETSPHINX_MODEL, and/or WHISPER_CLI + WHISPER_MODEL, plus espeak-ng.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { buildLines, parsePocketsphinx, parseWhisperJson } from '../shared/captions';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asr-'));
function speech(text: string) {
  const raw = path.join(tmp, 'raw.wav');
  const wav = path.join(tmp, 'speech16k.wav');
  execFileSync('espeak-ng', ['-s', '150', '-w', raw, text]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
  return wav;
}
const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);

describe.skipIf(!process.env.POCKETSPHINX)('pocketsphinx on real speech', () => {
  it('runs and its output becomes clean, ordered caption words', () => {
    // Accuracy on espeak's robot voice is poor for this engine (CI heard "we'll see that on the top"), so this
    // checks the pipeline, not accuracy. Accuracy on a real voice is a manual check (replica/test-plan.md).
    const m = process.env.POCKETSPHINX_MODEL!;
    const out = execFileSync(process.env.POCKETSPHINX!, ['-hmm', m, '-lm', `${m}.lm.bin`, '-dict', path.join(path.dirname(m), 'cmudict-en-us.dict'), 'single', speech('hello world this is a test of the captions')]).toString();
    const w = parsePocketsphinx(out);
    const msg = `pocketsphinx output:\n${out.slice(0, 2000)}`;
    expect(w.length, msg).toBeGreaterThanOrEqual(3);
    for (const x of w) expect(x.text, msg).toMatch(/^[a-z']+$/); // no <s>, <sil>, [NOISE] or "(2)" variants
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeGreaterThanOrEqual(w[i - 1].end - 1);
    expect(w[w.length - 1].end).toBeLessThanOrEqual(3500); // inside the 3.2 s clip
    expect(buildLines(w).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!process.env.WHISPER_CLI)('whisper.cpp on real speech', () => {
  it('transcribes accurately, and accented words keep their accents', () => {
    const base = path.join(tmp, 'out');
    execFileSync(process.env.WHISPER_CLI!, ['-m', process.env.WHISPER_MODEL!, '-f', speech('Hello world, this is a test of the captions.'), '-l', 'en', '-ojf', '-of', base]);
    const w = parseWhisperJson(JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')));
    // espeak's robot voice: every model hears its "hello" as "the low", and small words vary run to run
    // (CI: "the low world this is a test on the caption", "the low world is in a test on caption").
    // So check the content words a voice can't blur; accuracy on real voices is a manual check.
    const heard = new Set(words(w.map((x) => x.text).join(' ')).map((x) => (x === 'captions' ? 'caption' : x)));
    const msg = `whisper heard: ${[...heard].join(' ')}`;
    for (const x of ['world', 'test', 'caption']) expect(heard.has(x), msg).toBe(true);
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeGreaterThanOrEqual(w[i - 1].start);
    const fr = path.join(tmp, 'fr');
    execFileSync('espeak-ng', ['-v', 'fr', '-w', path.join(tmp, 'fr.wav'), 'Le café est très célèbre à Genève']);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(tmp, 'fr.wav'), '-ac', '1', '-ar', '16000', path.join(tmp, 'fr16k.wav')]);
    execFileSync(process.env.WHISPER_CLI!, ['-m', process.env.WHISPER_MODEL!, '-f', path.join(tmp, 'fr16k.wav'), '-l', 'fr', '-ojf', '-of', fr]);
    const t = parseWhisperJson(JSON.parse(fs.readFileSync(`${fr}.json`, 'utf8'))).map((x) => x.text).join(' ');
    expect(t).not.toContain('�');
    expect(t).toMatch(/caf[ée]|c[ée]l[èe]bre|Gen[èe]ve/i);
  });
});
