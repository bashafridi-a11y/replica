// Caption translation, main side: the per-language models (downloaded once, on request) and running them natively
// with onnxruntime-node. Where there is no native runtime (Intel Macs) the renderer runs the same code in
// WebAssembly, reading the files from the models folder.
import crypto from 'crypto';
import { app, net } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { marian, MODEL_FILES, translateTexts, TRANSLATE_TARGETS, type MarianConfig, type OrtLike, type OrtSession, type TranslateTarget } from '../shared/translate';

// Opus-MT models by the University of Helsinki language technology group (CC-BY 4.0), in ONNX form (Xenova/…)
const REPO = (model: string) => `https://huggingface.co/Xenova/${model}/resolve/main`;
/**
 * Pinned from the models workflow (.github/workflows/models.yml), which downloads each model, prints its size and
 * checksums, and runs a real translation. A file listed here must match; until a model is pinned, its files are
 * still checked for shape (ONNX header, valid JSON).
 */
const SHA256: Record<string, string> = {};

const modelsDir = () => process.env.KEEPFRAME_MODELS || path.join(app.getPath('userData'), 'models');
const dirOf = (model: string) => path.join(modelsDir(), 'translate', model);
const targetOf = (code: TranslateTarget) => TRANSLATE_TARGETS.find((x) => x.code === code)!;

export interface TranslateStatus {
  code: TranslateTarget;
  ready: boolean;
  dir: string;
}
export function translateStatus(): TranslateStatus[] {
  return TRANSLATE_TARGETS.map((x) => ({ code: x.code, dir: dirOf(x.model), ready: MODEL_FILES.every((f) => fs.existsSync(path.join(dirOf(x.model), f))) }));
}

async function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

export async function downloadTranslateModel(code: TranslateTarget, onProgress: (p: number) => void): Promise<void> {
  const { model } = targetOf(code);
  const dir = dirOf(model);
  fs.mkdirSync(path.join(dir, 'onnx'), { recursive: true });
  // sizes are only known as each file starts; weight the two model files most
  const weight = (f: string) => (f.endsWith('.onnx') ? 0.48 : 0.0133);
  let base = 0;
  for (const f of MODEL_FILES) {
    const dest = path.join(dir, f);
    if (fs.existsSync(dest)) {
      base += weight(f);
      continue;
    }
    const res = await net.fetch(`${REPO(model)}/${f}`);
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}). Check your internet connection.`);
    const total = Number(res.headers.get('content-length')) || 1;
    const part = `${dest}.part`;
    const out = fs.createWriteStream(part);
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      onProgress(Math.min(0.999, base + weight(f) * Math.min(1, got / total)));
    }
    await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
    const bad = () => {
      fs.rmSync(part, { force: true });
      return new Error('The downloaded model is not valid (it does not match the expected file). Try again.');
    };
    const key = `${model}/${f}`;
    if (SHA256[key] && (await sha256(part)) !== SHA256[key]) throw bad();
    if (f.endsWith('.onnx')) {
      const head = Buffer.alloc(1);
      const fd = fs.openSync(part, 'r');
      fs.readSync(fd, head, 0, 1, 0);
      fs.closeSync(fd);
      if (head[0] !== 0x08) throw bad(); // an ONNX file starts with its IR version field
    } else {
      try {
        JSON.parse(fs.readFileSync(part, 'utf8'));
      } catch {
        throw bad();
      }
    }
    fs.renameSync(part, dest);
    base += weight(f);
  }
  onProgress(1);
}

type Loaded = { run: (texts: string[], onProgress: (n: number) => void, cancelled: () => boolean) => Promise<string[]> };
const loaded = new Map<string, Promise<Loaded | null>>();

/** The model run natively; null where onnxruntime-node is not available (Intel Macs) or turned off for tests. */
function nativeTranslator(code: TranslateTarget): Promise<Loaded | null> {
  const t = targetOf(code);
  let p = loaded.get(t.model);
  if (p) return p;
  p = (async () => {
    if (process.env.KEEPFRAME_NO_NATIVE_AI === '1') return null;
    let ort: typeof import('onnxruntime-node');
    try {
      ort = await import('onnxruntime-node');
    } catch {
      return null;
    }
    const dir = dirOf(t.model);
    const opts = { intraOpNumThreads: Math.max(1, Math.min(4, os.cpus().length - 1)), graphOptimizationLevel: 'all' as const, executionProviders: ['cpu'] };
    const [enc, dec] = await Promise.all([
      ort.InferenceSession.create(path.join(dir, 'onnx/encoder_model_quantized.onnx'), opts),
      ort.InferenceSession.create(path.join(dir, 'onnx/decoder_model_quantized.onnx'), opts),
    ]);
    const tok = await loadTokenizer(dir);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as MarianConfig;
    const m = marian(ort as unknown as OrtLike, enc as unknown as OrtSession, dec as unknown as OrtSession);
    return { run: (texts, onProgress, cancelled) => translateTexts(m, tok, cfg, texts, 'prefix' in t ? t.prefix : undefined, onProgress, cancelled) };
  })();
  p.catch(() => loaded.delete(t.model));
  loaded.set(t.model, p);
  return p;
}

async function loadTokenizer(dir: string) {
  const { Tokenizer } = await import('@huggingface/tokenizers');
  const json = JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer_config.json'), 'utf8'));
  return new Tokenizer(json, config);
}

export async function hasNativeTranslate(code: TranslateTarget): Promise<boolean> {
  return !!(await nativeTranslator(code).catch(() => null));
}

let cancelFlag = false;
export function cancelTranslate() {
  cancelFlag = true;
}
/** Translate English texts into a language. Throws 'no-native' when the renderer has to do it (WebAssembly). */
export async function translateNative(code: TranslateTarget, texts: string[], onProgress: (p: number) => void): Promise<string[]> {
  const tr = await nativeTranslator(code);
  if (!tr) throw new Error('no-native');
  cancelFlag = false;
  return tr.run(texts, (n) => onProgress(n / texts.length), () => cancelFlag);
}
