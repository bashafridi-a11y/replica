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
const SHA256: Record<string, string> = {
  // models runs 46755240426 and 46756301934 (2026-12-01)
  'opus-mt-en-mul/config.json': 'fc12f9f431b4fb8dae1f7776c7ad3f9a5cf0fd6321231e11b45e35a2b11730f3', // 1390 bytes
  'opus-mt-en-mul/tokenizer.json': '988af0af5cab7758c7548320a8b76c6a264d1ddfeac61e3f08d38d04d7202d6e', // 6081943 bytes
  'opus-mt-en-mul/tokenizer_config.json': '2f651940d4cd828071a9c099392b49d31de6608aa328e885821f65b745d7ceb8', // 282 bytes
  'opus-mt-en-mul/onnx/encoder_model_quantized.onnx': 'f10f49c2691043ba7cfd2a85d86f84dddda428d4209cf9b495f6e114b313737a', // 52443550 bytes
  'opus-mt-en-mul/onnx/decoder_model_quantized.onnx': '12c04e64038937e2b51483e9b8cb378ee5be5bad0dbf206097ebe01e507ecc34', // 59382346 bytes
  'opus-mt-en-es/config.json': '499eae1f97eeba63172fc884f92fd727ae803b7ceb79c0f653aa4b011152af2f', // 1468 bytes
  'opus-mt-en-es/tokenizer.json': '285eb29e7155ee48851a77960797813f86a125f70d2c1a124f613f1fbd2b19c3', // 6262682 bytes
  'opus-mt-en-es/tokenizer_config.json': 'dfb00189b823fb0f15464e9c4e68dd8594f5e5ef5f8dc497468a37741e73aa1f', // 282 bytes
  'opus-mt-en-es/onnx/encoder_model_quantized.onnx': '03434edd1147e6c49e22066e9dc5888235e99cc35a6711d1c4ea5b06455d5da9', // 52899742 bytes
  'opus-mt-en-es/onnx/decoder_model_quantized.onnx': '2b45074cc819f1d901e40510d7bc0781d99327d16c7eca04518c4ee0c3d6ba10', // 59842102 bytes
  'opus-mt-en-ROMANCE/config.json': 'dc4f6f9ffbbf1196ff9e8329e5666fe190aef1b1c6806649d86b962b9bde292c', // 1508 bytes
  'opus-mt-en-ROMANCE/tokenizer.json': '31cabbd7e3857f21bcde266b0e84585ef3282133acce42d3765e8f31cb5f4040', // 6117691 bytes
  'opus-mt-en-ROMANCE/tokenizer_config.json': '666d091bdf094d476aac60b645efd7d18cac468510f5c71b327b7ae937126e05', // 503 bytes
  'opus-mt-en-ROMANCE/onnx/encoder_model_quantized.onnx': 'b4ddfd9338ba3d7c6b9c2d1410ed94fb7e06741226918cef6148031101bbd019', // 52899742 bytes
  'opus-mt-en-ROMANCE/onnx/decoder_model_quantized.onnx': 'ec98bfea479f392987bc0eb5696dbf9b042556144c9da249688b54b462a068bc', // 59842102 bytes
  'opus-mt-en-fr/config.json': 'b522b73fcc86f77981349c1df2a2e041eed0dbcbea4acf2635019cf21d51ffc0', // 1411 bytes
  'opus-mt-en-fr/tokenizer.json': '8391785c1a2139e7af4678571ccd8dc654ecbb72e4be186940f65d7c604f0246', // 5637839 bytes
  'opus-mt-en-fr/tokenizer_config.json': 'eb8dfaa142fe03627c8d035415f56c46284b6ee4a16e54c6e8236928ac5a1170', // 280 bytes
  'opus-mt-en-fr/onnx/encoder_model_quantized.onnx': '0a81bdba62f53223740a8c6c6f58e716eba8ea1f92dfa569caf27ed5e3b6a0f7', // 50090398 bytes
  'opus-mt-en-fr/onnx/decoder_model_quantized.onnx': 'bdacc5f38e4d2b805a2fc9f38cf43844cdea56666e735137dbacf2a54a785257', // 57010810 bytes
  'opus-mt-en-de/config.json': '517955ebf66cd6523f9982851dd41771b74fb2d9c00b4933ba2922ac7a63336f', // 1411 bytes
  'opus-mt-en-de/tokenizer.json': '8e0fcf45621ea87fa680c7f9969c37a7f819c1f4c7658a2e6e0879b866a14b17', // 5498450 bytes
  'opus-mt-en-de/tokenizer_config.json': '4500a1295197174119cf17f9b2e6eab2d5c3a9c64009fb1e37ebd2868bf1161c', // 280 bytes
  'opus-mt-en-de/onnx/encoder_model_quantized.onnx': '15834b45fabd2dfb8c6c029b3ca3e7289aeefd90ece798ce42bcf548d1bd3b8d', // 49366942 bytes
  'opus-mt-en-de/onnx/decoder_model_quantized.onnx': '75ef79aa9bde9e3dce9ca584c29507be5f464973f6c600c89ff419bc8de29ebc', // 56281702 bytes
  'opus-mt-en-it/config.json': '1cf40ab3aa16e8b6ea7c9766981de1da705a161564c0d5ad187c1e62e5c8ee85', // 1376 bytes
  'opus-mt-en-it/tokenizer.json': 'fb93411d5198eb85753bbd68e9ac24ccb42071003214851b2f37c81f2ea50416', // 7904597 bytes
  'opus-mt-en-it/tokenizer_config.json': '39ab5df0b1163bfa8a2728c37a3e81dc14a5ee910dcd33f49d46132f26bc4744', // 280 bytes
  'opus-mt-en-it/onnx/encoder_model_quantized.onnx': 'b51c5110c7ba356ef01ee400d427afe162e657de1d7a2e9a40deedd811b49e6f', // 60597150 bytes
  'opus-mt-en-it/onnx/decoder_model_quantized.onnx': 'd5c77fd7f60eebdf81d3f6f6fecd8e6804529cbcbecc2bb742fd60f225e2cf3e', // 67599646 bytes
  'opus-mt-en-hi/config.json': '2f7015bbf571018afd1a365d1ade99a648bc89edf3146be93ec0e23cbffd6302', // 1389 bytes
  'opus-mt-en-hi/tokenizer.json': 'f493d2d245a353cf9cb3d7f92ef60fd8d65f88efc91d73a1e22ee0f714a68928', // 6679560 bytes
  'opus-mt-en-hi/tokenizer_config.json': 'afb1524d71a7f14b031f41bd0e72c994b48a447c95ac565aba3fdb1f2707ebfe', // 282 bytes
  'opus-mt-en-hi/onnx/encoder_model_quantized.onnx': '3045cd6eaf06db96cff853204d6f0ffeb0c5af238a4f5a87a19fcaa94f7493c4', // 51337630 bytes
  'opus-mt-en-hi/onnx/decoder_model_quantized.onnx': 'f563f658721046b17aa3f3ec33d12efdb1497c962876ff7d7a5ca513f6b49f4e', // 58267786 bytes
  'opus-mt-en-ar/config.json': '8135d646cd810090349e8833b7ba593ac3b72d632f8858cb34925bdbcb6a1bea', // 1389 bytes
  'opus-mt-en-ar/tokenizer.json': '109bb62e1c598287f5960616c869e15be54785a3c2906903dafe044241d50b61', // 6748848 bytes
  'opus-mt-en-ar/tokenizer_config.json': '2ab016d442c2d3271a04547586a68322e9aedb65097349482d5374fe6d8abde2', // 282 bytes
  'opus-mt-en-ar/onnx/encoder_model_quantized.onnx': '53c354d87ced44b39085fe8a46a25f09ea4578d442dbce9663f3977228f8a04e', // 51773854 bytes
  'opus-mt-en-ar/onnx/decoder_model_quantized.onnx': '94e6bdf90866151787d014b7b77be0adb0f036418ee04d235ec01238aa8426b9', // 58707418 bytes
  'opus-mt-en-id/config.json': 'dc133cd3b445e4af3808fb7bfac9a0424611a10da64b94668f6865b28d4214f4', // 1376 bytes
  'opus-mt-en-id/tokenizer.json': 'a14ba2391d9a1a4be8d6515590d1dcdf548a7701caf2eb431070784f23e06861', // 5291338 bytes
  'opus-mt-en-id/tokenizer_config.json': '45b90c0bc4c60090ed9150e7997d339e9d11a7a122cf73ba2a704adcb9603085', // 280 bytes
  'opus-mt-en-id/onnx/encoder_model_quantized.onnx': '9bfc9cf0f400f86ec11da24b2f56380fcfabab17fb2dbcf7bb4c1754b7076e24', // 47674781 bytes
  'opus-mt-en-id/onnx/decoder_model_quantized.onnx': 'd46dea5d13bec5ed7552baa5c0917e0d3dfa32e14fb7f09eae534c50d0cfb42f', // 54576321 bytes
  'opus-mt-en-zh/config.json': '4727d1229a04f95bf6f39abf949d8080615433d99d6ebd85f81c09edd247d5fa', // 1503 bytes
  'opus-mt-en-zh/tokenizer.json': 'd0c7da27056e8f42adce9e76d8e792e5daa64e15f5acd2e7aabf0121877dd4c1', // 6380952 bytes
  'opus-mt-en-zh/tokenizer_config.json': 'a914596e6bff113a8428d4793b586da87cd0b95697a0e72aba90cc1d95858481', // 282 bytes
  'opus-mt-en-zh/onnx/encoder_model_quantized.onnx': 'd3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee', // 52899742 bytes
  'opus-mt-en-zh/onnx/decoder_model_quantized.onnx': '2c66a3981099b40edbb3a0d65e015d05964d42fecb9780f8422776eff5939112', // 59842102 bytes
  'opus-mt-en-ru/config.json': 'db16bf0ea7bac239273214c3b9ab44577884227371a9a25e0191b7baf8d6f167', // 1376 bytes
  'opus-mt-en-ru/tokenizer.json': '981cd3d9fef6bb4dda8082afda716b65deb6717cb3ef35ac0b57002c09dec2bb', // 7205388 bytes
  'opus-mt-en-ru/tokenizer_config.json': 'cafb5494f14bc8d395cc02ddaeeb0f8d85b0d9e20fd48371b5edc104cc2020ba', // 280 bytes
  'opus-mt-en-ru/onnx/encoder_model_quantized.onnx': '97f28d8295d231b7da721ded06fa8c034787df2122cd8f85b904abdc4d15bd53', // 51628446 bytes
  'opus-mt-en-ru/onnx/decoder_model_quantized.onnx': '7e4e602c31130176b086cd4bf31d6d08d44a6a367617e910870e0ea3e5408574', // 58560874 bytes
};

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
