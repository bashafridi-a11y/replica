import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { greedyDecode, marian, retimeLine, splitWords, translateTexts, type OrtLike, type OrtSession } from '../shared/translate';

const tiny = path.join(__dirname, 'fixtures', 'tiny-marian');

describe('caption translation', () => {
  it('decodes greedily until end of sentence, never choosing padding', async () => {
    // a fake model that wants to say 5, 6, 7 then stop (eos 1); padding (0) always scores highest and must be skipped
    const want = [5, 6, 7, 1];
    const m = {
      encode: async (ids: number[]) => ids,
      next: async (decoded: number[]) => {
        const s = new Float32Array(10).fill(-1);
        s[0] = 99;
        s[want[decoded.length - 1]] = 10;
        return s;
      },
    };
    expect(await greedyDecode(m, [3, 4, 1], { start: 0, eos: 1, pad: 0 })).toEqual([5, 6, 7]);
  });

  it('stops a model that repeats itself', async () => {
    const loop = [5, 6, 7];
    const m = { encode: async () => null, next: async (d: number[]) => { const s = new Float32Array(10); s[loop[(d.length - 1) % 3]] = 1; return s; } };
    const out = await greedyDecode(m, [3, 4, 1], { start: 0, eos: 1, pad: 0, maxLen: 200 });
    expect(out.length).toBeLessThan(20);
  });

  it('keeps the line\'s time span and shares it between the new words by length', () => {
    const line = { start: 1000, end: 3000, text: 'hello world', words: [{ start: 1000, end: 1800, text: 'hello' }, { start: 1900, end: 3000, text: 'world' }] };
    const r = retimeLine(line, 'hola mundo grande');
    expect(r.text).toBe('hola mundo grande');
    expect(r.words.map((w) => w.text)).toEqual(['hola', 'mundo', 'grande']);
    expect(r.words[0].start).toBe(1000);
    expect(r.words[2].end).toBe(3000);
    expect(r.words[1].end - r.words[1].start).toBeGreaterThan(r.words[0].end - r.words[0].start); // "mundo" is longer
  });

  it('keeps a Chinese or Japanese line as one word (they are written without spaces)', () => {
    expect(splitWords('你好 世界')).toEqual(['你好世界']);
    expect(splitWords('こんにちは')).toEqual(['こんにちは']);
    expect(splitWords('hola  mundo')).toEqual(['hola', 'mundo']);
  });

  // the native runtime where this computer has one, else WebAssembly, as the app does (onnxruntime-node has no
  // Intel Mac build, so on Intel Macs the app translates with WebAssembly)
  const native = fs.existsSync(path.join(__dirname, '..', 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', process.platform, process.arch));
  it(`runs a Marian-shaped model with the real tokenizer and ${native ? 'onnxruntime-node' : 'onnxruntime-web (WebAssembly)'}`, async () => {
    let ort: typeof import('onnxruntime-node') | typeof import('onnxruntime-web/wasm');
    if (native) ort = await import('onnxruntime-node');
    else {
      const web = await import('onnxruntime-web/wasm');
      web.env.wasm.wasmPaths = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist') + path.sep;
      web.env.wasm.numThreads = 1;
      ort = web;
    }
    const { Tokenizer } = await import('@huggingface/tokenizers');
    const s = (f: string) => ort.InferenceSession.create(new Uint8Array(fs.readFileSync(path.join(tiny, 'onnx', f))));
    const m = marian(ort as unknown as OrtLike, (await s('encoder_model_quantized.onnx')) as unknown as OrtSession, (await s('decoder_model_quantized.onnx')) as unknown as OrtSession);
    const json = (f: string) => JSON.parse(fs.readFileSync(path.join(tiny, f), 'utf8'));
    const tok = new Tokenizer(json('tokenizer.json'), json('tokenizer_config.json'));
    const done: number[] = [];
    const out = await translateTexts(m, tok, json('config.json'), ['hello world', 'Hello friends', ''], undefined, (n) => done.push(n));
    expect(out).toEqual(['hola mundo', 'hola amigos', '']);
    expect(done).toEqual([1, 2]);
  });
});
