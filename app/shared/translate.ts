// Caption translation, the pure parts. English captions are translated line by line with a small offline model
// (Opus-MT, a Marian encoder-decoder); captions in another language are first re-heard as English by Whisper.
// The model is passed in as two functions, so the decoding and the timing can be tested without it.

/** Languages captions can be translated into (from English), with the model that does it. */
export const TRANSLATE_TARGETS = [
  { code: 'es', model: 'opus-mt-en-es' },
  { code: 'pt', model: 'opus-mt-en-ROMANCE', prefix: '>>pt_BR<<' },
  { code: 'fr', model: 'opus-mt-en-fr' },
  { code: 'de', model: 'opus-mt-en-de' },
  { code: 'it', model: 'opus-mt-en-it' },
  { code: 'hi', model: 'opus-mt-en-hi' },
  { code: 'ur', model: 'opus-mt-en-mul', prefix: '>>urd<<' }, // no English→Urdu model is published in ONNX form
  { code: 'ar', model: 'opus-mt-en-ar', prefix: '>>ara<<' },
  { code: 'id', model: 'opus-mt-en-id' },
  { code: 'zh', model: 'opus-mt-en-zh', prefix: '>>cmn_Hans<<' },
  // Japanese: no usable model is published in ONNX form yet (opus-mt-en-jap was trained on Bible text)
  { code: 'ru', model: 'opus-mt-en-ru' },
] as const;
export type TranslateTarget = (typeof TRANSLATE_TARGETS)[number]['code'];

export interface Seq2Seq {
  /** encoder: token ids -> hidden states (opaque) */
  encode(ids: number[]): Promise<unknown>;
  /** decoder: the tokens so far + the encoder states -> scores for the next token */
  next(decoded: number[], encoded: unknown): Promise<Float32Array>;
}

/** Greedy decoding: the most likely next token until end-of-sentence. Never picks the padding token. */
export async function greedyDecode(m: Seq2Seq, ids: number[], o: { start: number; eos: number; pad: number; maxLen?: number }): Promise<number[]> {
  const enc = await m.encode(ids);
  const out = [o.start];
  const maxLen = o.maxLen ?? Math.min(512, ids.length * 3 + 10);
  while (out.length < maxLen) {
    const scores = await m.next(out, enc);
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < scores.length; i++) {
      if (i === o.pad) continue;
      if (scores[i] > bestScore) {
        bestScore = scores[i];
        best = i;
      }
    }
    if (best === o.eos || best < 0) break;
    out.push(best);
    // stop a model stuck repeating the same 3 tokens over and over
    const n = out.length;
    if (n > 12 && out.slice(n - 3).join() === out.slice(n - 6, n - 3).join() && out.slice(n - 3).join() === out.slice(n - 9, n - 6).join()) break;
  }
  return out.slice(1);
}

interface Line {
  start: number;
  end: number;
  text: string;
  words: { start: number; end: number; text: string }[];
}

const NO_SPACES = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/; // Chinese and Japanese are written without spaces

/**
 * Words of a translated line, split at spaces. Chinese and Japanese are written without spaces and captions join
 * words with a space, so there a line stays one word (it highlights as a whole in karaoke styles).
 */
export function splitWords(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  return NO_SPACES.test(t) ? [t.replace(/\s+/g, '')] : t.split(/\s+/);
}

/**
 * A caption line with new text in the same time span. The original words' timing can't carry over (word order
 * changes), so the new words share the span in proportion to their length, which keeps karaoke highlighting close.
 */
export function retimeLine<L extends Line>(line: L, text: string): L {
  const ws = splitWords(text);
  const total = ws.reduce((n, w) => n + w.length, 0) || 1;
  const span = line.end - line.start;
  let t = line.start;
  const words = ws.map((w) => {
    const d = (span * w.length) / total;
    const word = { start: Math.round(t), end: Math.round(t + d), text: w };
    t += d;
    return word;
  });
  return { ...line, text: ws.join(' '), words };
}

// ---- running an Opus-MT (Marian) model with onnxruntime (node or web: same API) ----

/** The parts of onnxruntime this uses; onnxruntime-node and onnxruntime-web both fit. */
export interface OrtLike {
  Tensor: new (type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[]) => unknown;
}
export interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: unknown; dims: readonly number[] }>>;
}
export interface MarianConfig {
  decoder_start_token_id: number;
  eos_token_id: number;
  pad_token_id: number;
}
export interface TextTokenizer {
  encode(text: string): { ids: number[] };
  token_to_id(token: string): number | undefined;
  decode(ids: number[], opts: { skip_special_tokens: boolean }): string;
}

const i64 = (ids: number[]) => BigInt64Array.from(ids.map((x) => BigInt(x)));

/** Encoder + decoder sessions (the decoder without cache: caption lines are short) as a Seq2Seq. */
export function marian(ort: OrtLike, encoder: OrtSession, decoder: OrtSession): Seq2Seq {
  return {
    async encode(ids) {
      const r = await encoder.run({ input_ids: new ort.Tensor('int64', i64(ids), [1, ids.length]), attention_mask: new ort.Tensor('int64', i64(ids.map(() => 1)), [1, ids.length]) });
      return { states: r[encoder.outputNames[0]], n: ids.length };
    },
    async next(decoded, enc) {
      const e = enc as { states: unknown; n: number };
      const feeds: Record<string, unknown> = {
        input_ids: new ort.Tensor('int64', i64(decoded), [1, decoded.length]),
        encoder_hidden_states: e.states,
        encoder_attention_mask: new ort.Tensor('int64', i64(new Array(e.n).fill(1)), [1, e.n]),
      };
      const r = await decoder.run(Object.fromEntries(Object.entries(feeds).filter(([k]) => decoder.inputNames.includes(k))));
      const logits = r[decoder.outputNames[0]];
      const vocab = logits.dims[logits.dims.length - 1];
      const all = logits.data as Float32Array;
      return all.subarray(all.length - vocab);
    },
  };
}

/** Translate texts one by one. `prefix` picks the language in multilingual models (">>pt_BR<<"). */
export async function translateTexts(m: Seq2Seq, tok: TextTokenizer, cfg: MarianConfig, texts: string[], prefix: string | undefined, onProgress?: (done: number) => void, cancelled?: () => boolean): Promise<string[]> {
  const out: string[] = [];
  for (const [i, text] of texts.entries()) {
    if (cancelled?.()) throw new Error('cancelled');
    if (!text.trim()) {
      out.push(text);
      continue;
    }
    // a multilingual model is told the language by a token like >>pt_BR<< in front; the tokenizer would split it
    // into pieces, so look it up whole (as Marian's own tokenizer does)
    let ids = tok.encode(text).ids;
    if (prefix) {
      const id = tok.token_to_id(prefix);
      if (id === undefined) throw new Error(`This translation model has no ${prefix} language token.`);
      ids = [id, ...ids];
    }
    const res = await greedyDecode(m, ids, { start: cfg.decoder_start_token_id, eos: cfg.eos_token_id, pad: cfg.pad_token_id });
    out.push(tok.decode(res, { skip_special_tokens: true }).trim());
    onProgress?.(i + 1);
  }
  return out;
}

/** The files of one model, as published in ONNX form (encoder, decoder without cache, tokenizer, config). */
export const MODEL_FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_quantized.onnx'] as const;
