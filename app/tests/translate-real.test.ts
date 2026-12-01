// The real Opus-MT models (downloaded by .github/workflows/models.yml into TRANSLATE_MODELS/<model>/): each one
// that is present must translate English into its language and script, natively and in WebAssembly.
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { marian, MODEL_FILES, translateTexts, TRANSLATE_TARGETS, type OrtLike, type OrtSession } from '../shared/translate';

const dir = process.env.TRANSLATE_MODELS;
const SCRIPT: Record<string, RegExp> = { hi: /[ऀ-ॿ]/, ur: /[؀-ۿ]/, ar: /[؀-ۿ]/, zh: /[一-鿿]/, ja: /[぀-ヿ一-鿿]/, ru: /[Ѐ-ӿ]/ };
// a word each translation should contain, so a model that answers in the wrong language fails
const WORD: Record<string, RegExp> = { es: /hola|gracias/, pt: /olá|obrigad|vídeo/, fr: /bonjour|merci/, de: /hallo|danke/, it: /ciao|grazie/, id: /terima kasih|halo/, ru: /спасибо|привет/ };
const TEXTS = ['Hello, how are you today?', 'This video shows you how to edit faster.', 'Thank you for watching!'];

describe.skipIf(!dir)('real translation models', () => {
  for (const target of TRANSLATE_TARGETS) {
    const m = path.join(dir ?? '', target.model);
    const present = !!dir && MODEL_FILES.every((f) => fs.existsSync(path.join(m, f)));
    it.skipIf(!present)(`${target.code} (${target.model})`, async () => {
      const ort = await import('onnxruntime-node');
      const { Tokenizer } = await import('@huggingface/tokenizers');
      const json = (f: string) => JSON.parse(fs.readFileSync(path.join(m, f), 'utf8'));
      const tok = new Tokenizer(json('tokenizer.json'), json('tokenizer_config.json'));
      const s = (f: string) => ort.InferenceSession.create(path.join(m, 'onnx', f));
      const model = marian(ort as unknown as OrtLike, (await s('encoder_model_quantized.onnx')) as unknown as OrtSession, (await s('decoder_model_quantized.onnx')) as unknown as OrtSession);
      const t0 = Date.now();
      const out = await translateTexts(model, tok, json('config.json'), TEXTS, 'prefix' in target ? target.prefix : undefined);
      console.log(`${target.code}: ${Date.now() - t0} ms\n  ${out.join('\n  ')}`);
      for (const [i, o] of out.entries()) {
        expect(o.length).toBeGreaterThan(3);
        expect(o.toLowerCase()).not.toBe(TEXTS[i].toLowerCase());
        if (SCRIPT[target.code]) expect(o).toMatch(SCRIPT[target.code]);
        expect(o).not.toMatch(/>>|<</); // the language token must not leak into the text
      }
      if (WORD[target.code]) expect(out.join(' ').toLowerCase()).toMatch(WORD[target.code]);
      // WebAssembly (Intel Macs) gives the same words
      const web = await import('onnxruntime-web/wasm');
      web.env.wasm.wasmPaths = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist') + path.sep;
      web.env.wasm.numThreads = 1;
      const w = (f: string) => web.InferenceSession.create(new Uint8Array(fs.readFileSync(path.join(m, 'onnx', f))));
      const wm = marian(web as unknown as OrtLike, (await w('encoder_model_quantized.onnx')) as unknown as OrtSession, (await w('decoder_model_quantized.onnx')) as unknown as OrtSession);
      // (quantized arithmetic differs slightly between the two runtimes, so the wording can differ a little)
      const [wasm] = await translateTexts(wm, tok, json('config.json'), TEXTS.slice(0, 1), 'prefix' in target ? target.prefix : undefined);
      console.log(`  wasm: ${wasm}`);
      expect(wasm.length).toBeGreaterThan(3);
      if (SCRIPT[target.code]) expect(wasm).toMatch(SCRIPT[target.code]);
    }, 120_000);
  }
});
