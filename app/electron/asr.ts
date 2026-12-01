// Speech to text for captions. Engines run as separate processes:
//  - whisper.cpp (`whisper-cli`), multilingual: the base model ships with the app; others download on first use
//  - pocketsphinx (`pocketsphinx`), English only, model shipped with the binary
//  - fixture (tests only): KEEPFRAME_ASR_FIXTURE points at recorded engine output
import { ChildProcess, spawn } from 'child_process';
import { app, net } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildAudio } from '../shared/audio';
import { buildLines, parsePocketsphinx, parseWhisperJson, splitSoundEvents, Word } from '../shared/captions';
import type { CaptionEngineInfo, Project, Transcript } from '../shared/types';
import { FFMPEG, run } from './ffmpeg';

const exe = (n: string) => (process.platform === 'win32' ? `${n}.exe` : n);
const resources = () => (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '';
const modelsDir = () => path.join(app.getPath('userData'), 'models');

export const WHISPER_MODELS: { id: string; file: string; name: string; mb: number; detail: string }[] = [
  { id: 'whisper-base', file: 'ggml-base.bin', name: 'Accurate (Whisper base)', mb: 142, detail: '99 languages, good for most videos' },
  { id: 'whisper-small', file: 'ggml-small.bin', name: 'Most accurate (Whisper small)', mb: 466, detail: '99 languages, slower, best with accents and noise' },
  { id: 'whisper-tiny', file: 'ggml-tiny.bin', name: 'Fast (Whisper tiny)', mb: 75, detail: '99 languages, quickest, less accurate' },
];
/** The model inside the installer (resources/models/whisper), so good captions work offline straight away. */
export const BUILTIN_WHISPER = { id: 'whisper-builtin', file: 'ggml-base-q5_1.bin', name: 'Accurate (Whisper, built in)', detail: '99 languages, works offline, nothing to download' };
const builtinModel = () => process.env.KEEPFRAME_WHISPER_BUILTIN || path.join(resources(), 'models', 'whisper', BUILTIN_WHISPER.file);
/** Where a Whisper engine's model lives: inside the app for the built-in one, else in the user's data folder. */
function whisperModelPath(id: string): string | null {
  if (id === BUILTIN_WHISPER.id) return builtinModel();
  const m = WHISPER_MODELS.find((x) => x.id === id);
  return m ? path.join(modelsDir(), m.file) : null;
}
const modelUrl = (file: string) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`;

function findBin(envName: string, name: string): string | null {
  const env = process.env[envName];
  if (env) return fs.existsSync(env) ? env : null;
  const bundled = path.join(resources(), 'bin', exe(name));
  if (fs.existsSync(bundled)) return bundled;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const p = path.join(dir, exe(name));
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

const whisperBin = () => findBin('WHISPER_CLI', 'whisper-cli');
const sphinxBin = () => findBin('POCKETSPHINX', 'pocketsphinx');
const sphinxModel = () => process.env.POCKETSPHINX_MODEL || path.join(resources(), 'models', 'pocketsphinx', 'en-us');

export function engines(): CaptionEngineInfo[] {
  const wb = whisperBin();
  const builtin = fs.existsSync(builtinModel());
  const out: CaptionEngineInfo[] = [];
  if (builtin)
    out.push({ id: BUILTIN_WHISPER.id, name: BUILTIN_WHISPER.name, detail: BUILTIN_WHISPER.detail, languages: 'many', ready: !!wb, needs: wb ? undefined : 'The Whisper engine is not installed in this build.' });
  // the full base model adds little over the built-in one, so it is only offered when that is missing
  for (const m of WHISPER_MODELS.filter((x) => !(builtin && x.id === 'whisper-base'))) {
    const model = path.join(modelsDir(), m.file);
    const hasModel = fs.existsSync(model);
    out.push({
      id: m.id, name: m.name, detail: m.detail, languages: 'many',
      ready: !!wb && hasModel,
      needs: !wb ? 'The Whisper engine is not installed in this build.' : hasModel ? undefined : `Downloads a ${m.mb} MB model once.`,
      downloadMB: hasModel ? undefined : m.mb,
    });
  }
  const sb = sphinxBin();
  const sm = sphinxModel();
  out.push({
    id: 'basic', name: 'Basic (built in, English)', detail: 'Works offline straight away. Less accurate than Whisper.', languages: 'en',
    ready: !!sb && fs.existsSync(sm), needs: sb ? (fs.existsSync(sm) ? undefined : 'Its English model is missing.') : 'The basic engine is not installed in this build.',
  });
  if (process.env.KEEPFRAME_ASR_FIXTURE) out.unshift({ id: 'fixture', name: 'Test engine (recorded output)', detail: 'Development only', languages: 'many', ready: true });
  return out;
}

/** Download a Whisper model over HTTPS; checks the ggml header and size before keeping it. */
export async function downloadModel(id: string, onProgress: (p: number) => void): Promise<void> {
  const m = WHISPER_MODELS.find((x) => x.id === id);
  if (!m) throw new Error('Unknown model');
  fs.mkdirSync(modelsDir(), { recursive: true });
  const dest = path.join(modelsDir(), m.file);
  const part = `${dest}.part`;
  const res = await net.fetch(modelUrl(m.file));
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}). Check your internet connection.`);
  const total = Number(res.headers.get('content-length')) || m.mb * 1048576;
  const outFile = fs.createWriteStream(part);
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!outFile.write(value)) await new Promise((r) => outFile.once('drain', r));
    onProgress(Math.min(0.999, got / total));
  }
  await new Promise<void>((r, j) => outFile.end((e?: Error | null) => (e ? j(e) : r())));
  const head = Buffer.alloc(4);
  const fd = fs.openSync(part, 'r');
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  // ggml files start with the magic 0x67676d6c ("lmgg" little-endian)
  if (head.readUInt32LE(0) !== 0x67676d6c || got < m.mb * 1048576 * 0.9) {
    fs.rmSync(part, { force: true });
    throw new Error('The downloaded model is not valid. Try again.');
  }
  fs.renameSync(part, dest);
  onProgress(1);
}

let current: ChildProcess | null = null;
export function cancel() {
  current?.kill('SIGKILL');
  current = null;
}

function runTracked(bin: string, args: string[], onStderr?: (s: string) => void): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    current = p;
    let out = '';
    let err = '';
    p.stdout!.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr!.on('data', (d: Buffer) => {
      const s = d.toString();
      err = (err + s).slice(-8000);
      onStderr?.(s);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (current === p) current = null;
      resolve({ code: code ?? -1, stdout: out, stderr: err });
    });
  });
}

/** Render the voice audio of the timeline to 16 kHz mono (music tracks left out unless asked). */
async function voiceWav(project: Project, includeMusic: boolean, dir: string): Promise<string> {
  const p: Project = includeMusic ? project : { ...project, tracks: project.tracks.map((t) => (t.kind === 'audio' ? { ...t, muted: true } : t)) };
  const mix = path.join(dir, 'mix.wav');
  const plan = buildAudio(p, mix);
  if (plan.clips === 0) throw new Error(includeMusic ? 'There is no sound on the timeline.' : 'There is no voice on the video tracks. Turn on "include music tracks" if the voice is on an audio track.');
  const r = await run(FFMPEG(), plan.args);
  if (r.code !== 0) throw new Error('Could not prepare the audio');
  const wav = path.join(dir, 'voice16k.wav');
  const r2 = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', mix, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
  if (r2.code !== 0) throw new Error('Could not prepare the audio');
  return wav;
}

export async function transcribe(args: { project: Project; engine: string; language: string; includeMusic: boolean; translate?: boolean }, onProgress: (p: number) => void): Promise<Transcript> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-asr-'));
  try {
    let words: Word[];
    let language: string | undefined;
    const heard = (json: { result?: { language?: string } }) => (args.translate ? 'en' : json.result?.language || (args.language !== 'auto' ? args.language : undefined));
    if (args.engine === 'fixture') {
      const fx = process.env.KEEPFRAME_ASR_FIXTURE!;
      await voiceWav(args.project, args.includeMusic, dir); // still exercise the audio path
      const raw = fs.readFileSync(fx, 'utf8');
      if (fx.endsWith('.jsonl') || raw.trim().startsWith('{"b"')) {
        words = parsePocketsphinx(raw);
        language = 'en';
      } else {
        const json = JSON.parse(raw);
        words = parseWhisperJson(json);
        language = heard(json);
      }
    } else if (args.engine === 'basic') {
      if (args.translate) throw new Error('The basic engine can only write English captions of English speech. Pick a Whisper engine to translate.');
      const bin = sphinxBin();
      if (!bin) throw new Error('The basic engine is not installed in this build.');
      const wav = await voiceWav(args.project, args.includeMusic, dir);
      const m = sphinxModel();
      onProgress(0.1);
      const r = await runTracked(bin, ['-hmm', m, '-lm', `${m}.lm.bin`, '-dict', path.join(path.dirname(m), 'cmudict-en-us.dict'), 'single', wav]);
      if (r.code !== 0) throw new Error(`Recognition failed: ${r.stderr.trim().split('\n').pop()}`);
      words = parsePocketsphinx(r.stdout);
      language = 'en';
    } else {
      const model = whisperModelPath(args.engine);
      const bin = whisperBin();
      if (!model || !bin) throw new Error('The Whisper engine is not installed in this build.');
      if (!fs.existsSync(model)) throw new Error(args.engine === BUILTIN_WHISPER.id ? 'The built-in model is missing. Reinstall Keepframe, or download a model.' : 'Download the model first.');
      const wav = await voiceWav(args.project, args.includeMusic, dir);
      const outBase = path.join(dir, 'out');
      const r = await runTracked(
        bin,
        // -tr: Whisper's own translation, any spoken language into English captions, still offline
        ['-m', model, '-f', wav, '-l', args.language || 'auto', ...(args.translate ? ['-tr'] : []), '-ojf', '-of', outBase, '-pp', '-t', String(Math.max(1, Math.min(8, os.cpus().length - 1)))],
        (s) => {
          const mm = [...s.matchAll(/progress\s*=\s*(\d+)%/g)].pop();
          if (mm) onProgress(Number(mm[1]) / 100);
        },
      );
      if (r.code !== 0 || !fs.existsSync(`${outBase}.json`)) throw new Error(`Recognition failed: ${r.stderr.trim().split('\n').pop()}`);
      const json = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8'));
      words = parseWhisperJson(json);
      language = heard(json);
    }
    onProgress(1);
    const { words: spoken, events } = splitSoundEvents(words);
    return { lines: buildLines(spoken), events, language };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
