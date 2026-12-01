// Translate the captions into another language, on this computer. Captions that are not in English are first
// re-heard as English by Whisper (its own translation), then English is translated with an Opus-MT model,
// natively in main where possible, else here in WebAssembly (Intel Macs).
import { wordsFor } from '../../shared/captions';
import { marian, retimeLine, translateTexts, TRANSLATE_TARGETS, type MarianConfig, type OrtLike, type OrtSession, type TranslateTarget } from '../../shared/translate';
import type { CaptionLine, Project } from '../../shared/types';
import * as A from './actions';
import { api, mediaUrl } from './api';
import { t } from './i18n';
import { useStore } from './store';

const P = () => useStore.getState().project!;
const captionsOf = (p: Project) => p.tracks.find((tr_) => tr_.captions);

/** The caption track as lines (timeline ms), in order. */
export function currentLines(p: Project): CaptionLine[] {
  const tr_ = captionsOf(p);
  return [...(tr_?.clips ?? [])]
    .sort((a, b) => a.startMs - b.startMs)
    .map((c) => ({
      start: c.startMs,
      end: c.startMs + c.durationMs,
      text: c.text?.content ?? '',
      words: wordsFor(c).map((w) => ({ start: c.startMs + w.t0, end: c.startMs + w.t1, text: w.text })),
    }));
}

async function wasmTranslate(code: TranslateTarget, texts: string[], onProgress: (p: number) => void, cancelled: () => boolean): Promise<string[]> {
  const { dir, files } = await api.translateModelFiles(code);
  const get = async (f: string) => {
    const r = await fetch(mediaUrl(`${dir}/${f}`));
    if (!r.ok) throw new Error(t('Download the translation model first.'));
    return r;
  };
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.wasmPaths = new URL('./ort/', window.location.href).href;
  ort.env.wasm.numThreads = 1;
  const session = async (f: string) => ort.InferenceSession.create(new Uint8Array(await (await get(f)).arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const [enc, dec] = [await session(files.find((f) => f.includes('encoder'))!), await session(files.find((f) => f.includes('decoder'))!)];
  const { Tokenizer } = await import('@huggingface/tokenizers');
  const tok = new Tokenizer(await (await get('tokenizer.json')).json(), await (await get('tokenizer_config.json')).json());
  const cfg = (await (await get('config.json')).json()) as MarianConfig;
  const target = TRANSLATE_TARGETS.find((x) => x.code === code)!;
  const m = marian(ort as unknown as OrtLike, enc as unknown as OrtSession, dec as unknown as OrtSession);
  return translateTexts(m, tok, cfg, texts, 'prefix' in target ? target.prefix : undefined, (n) => onProgress(n / texts.length), cancelled);
}

/**
 * Translate the captions into `code` ('en' or a TRANSLATE_TARGETS code). The caption style and position stay; one
 * undo step (two when the captions first had to be re-heard in English).
 */
export async function translateCaptions(code: string, onStep: (step: string, p: number) => void, cancelled: () => boolean): Promise<void> {
  const tr_ = captionsOf(P());
  if (!tr_?.clips.length) throw new Error(t('Make captions first.'));
  const from = tr_.captionLang ?? 'en';
  if (from === code) throw new Error(t('The captions are already in that language.'));
  let lines = currentLines(P());
  if (from !== 'en') {
    // English first: Whisper hears the speech again and writes it in English
    onStep(t('Listening in English…'), 0);
    const engines = await api.captionEngines();
    const engine = engines.find((e) => e.ready && e.languages === 'many');
    if (!engine) throw new Error(t('Translating from this language needs a Whisper caption engine. Download one in the Captions tab.'));
    const english = await api.transcribe({ project: P(), engine: engine.id, language: from, includeMusic: false, translate: true });
    if (!english.lines.length) throw new Error(t('No speech was found.'));
    lines = english.lines;
    if (code === 'en') {
      A.replaceCaptionLines(lines, 'en');
      return;
    }
  }
  const target = code as TranslateTarget;
  const status = await api.translateStatus();
  if (!status.find((s) => s.code === target)?.ready) {
    onStep(t('Downloading the translation model…'), 0);
    await api.translateDownload(target);
  }
  onStep(t('Translating…'), 0);
  const texts = lines.map((l) => l.text);
  let out: string[];
  try {
    out = await api.translateNative(target, texts);
  } catch (e) {
    if (!/no-native/.test(String((e as Error).message))) throw e;
    out = await wasmTranslate(target, texts, (p) => onStep(t('Translating…'), p), cancelled);
  }
  if (cancelled()) throw new Error('cancelled');
  A.replaceCaptionLines(lines.map((l, i) => retimeLine(l, out[i] || l.text)), target);
}
