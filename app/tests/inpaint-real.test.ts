// The real LaMa model on a real picture. Runs where the model is available (CI release job): LAMA_MODEL=path.onnx
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { newEraseArea } from '../shared/erase';
import { inpaintFrame, LAMA_SIZE } from '../shared/inpaint';

type Run = (image: Float32Array, mask: Float32Array) => Promise<Float32Array>;
async function runner(ort: typeof import('onnxruntime-node') | typeof import('onnxruntime-web/wasm'), model: Uint8Array | string, opts: object): Promise<Run> {
  const session = await (ort.InferenceSession.create as (m: Uint8Array | string, o: object) => Promise<import('onnxruntime-node').InferenceSession>)(model, opts);
  const maskName = session.inputNames.find((x) => /mask/i.test(x)) ?? session.inputNames[1];
  const imageName = session.inputNames.find((x) => x !== maskName) ?? session.inputNames[0];
  return async (image, mask) => {
    const r = await session.run({
      [imageName]: new ort.Tensor('float32', image, [1, 3, LAMA_SIZE, LAMA_SIZE]),
      [maskName]: new ort.Tensor('float32', mask, [1, 1, LAMA_SIZE, LAMA_SIZE]),
    });
    return r[session.outputNames[0]].data as Float32Array;
  };
}

/** Erase a white square from a gradient; returns the mean error at its centre and the time taken. */
async function erase(run: Run): Promise<{ err: number; ms: number; got: number[]; want: number[] }> {
  const W = 640, H = 360;
  const f = new Uint8Array(W * H * 4);
  const bg = (x: number) => [40 + Math.round((x * 120) / W), 90, 140];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) f.set(Math.abs(x - 320) < 20 && Math.abs(y - 180) < 20 ? [255, 255, 255, 255] : [...bg(x), 255], (y * W + x) * 4);
  const t0 = Date.now();
  await inpaintFrame(f, W, H, [{ ...newEraseArea('ai'), x: 0.5, y: 0.5, w: 0.1, h: 0.18, feather: 0.2 }], run);
  const ms = Date.now() - t0;
  const got = [...f.subarray((180 * W + 320) * 4, (180 * W + 320) * 4 + 3)];
  const want = bg(320);
  return { err: got.reduce((s, v, i) => s + Math.abs(v - want[i]), 0) / 3, ms, got, want };
}

describe.skipIf(!process.env.LAMA_MODEL)('LaMa inpainting (real model)', () => {
  it('native (onnxruntime-node, what the app uses on most computers) erases a mark', async () => {
    const ort = await import('onnxruntime-node');
    const run = await runner(ort, process.env.LAMA_MODEL!, { executionProviders: ['cpu'], intraOpNumThreads: Math.max(1, os.cpus().length - 1) });
    await erase(run); // warm-up
    const r = await erase(run);
    console.log(`LaMa native: one frame in ${r.ms} ms on ${os.cpus().length} cores`);
    expect(r.err, `centre ${r.got} vs gradient ${r.want}`).toBeLessThan(25);
  }, 180_000);

  it('WebAssembly (the fallback, e.g. Intel Macs) erases a mark too', async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist') + path.sep;
    const run = await runner(ort, new Uint8Array(fs.readFileSync(process.env.LAMA_MODEL!)), { executionProviders: ['wasm'] });
    const r = await erase(run);
    console.log(`LaMa WebAssembly: one frame in ${r.ms} ms`);
    expect(r.err, `centre ${r.got} vs gradient ${r.want}`).toBeLessThan(25);
  }, 180_000);
});
