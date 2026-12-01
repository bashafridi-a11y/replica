// The real LaMa model on a real picture. Runs where the model is available (CI release job): LAMA_MODEL=path.onnx
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { newEraseArea } from '../shared/erase';
import { inpaintFrame, LAMA_SIZE } from '../shared/inpaint';

describe.skipIf(!process.env.LAMA_MODEL)('LaMa inpainting (real model)', () => {
  it('erases a white square from a gradient, leaving something close to the gradient', async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist') + path.sep;
    const session = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(process.env.LAMA_MODEL!)), { executionProviders: ['wasm'] });
    const maskName = session.inputNames.find((x) => /mask/i.test(x)) ?? session.inputNames[1];
    const imageName = session.inputNames.find((x) => x !== maskName) ?? session.inputNames[0];
    const W = 640, H = 360;
    const f = new Uint8Array(W * H * 4);
    const bg = (x: number) => [40 + Math.round((x * 120) / W), 90, 140];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) f.set(Math.abs(x - 320) < 20 && Math.abs(y - 180) < 20 ? [255, 255, 255, 255] : [...bg(x), 255], (y * W + x) * 4);
    const t0 = Date.now();
    await inpaintFrame(f, W, H, [{ ...newEraseArea('ai'), x: 0.5, y: 0.5, w: 0.1, h: 0.18, feather: 0.2 }], async (image, mask) => {
      const r = await session.run({
        [imageName]: new ort.Tensor('float32', image, [1, 3, LAMA_SIZE, LAMA_SIZE]),
        [maskName]: new ort.Tensor('float32', mask, [1, 1, LAMA_SIZE, LAMA_SIZE]),
      });
      return r[session.outputNames[0]].data as Float32Array;
    });
    console.log(`LaMa: one frame in ${Date.now() - t0} ms; inputs ${session.inputNames.join(',')}; output ${session.outputNames.join(',')}`);
    const c = [...f.subarray((180 * W + 320) * 4, (180 * W + 320) * 4 + 3)];
    const want = bg(320);
    const err = c.reduce((s, v, i) => s + Math.abs(v - want[i]), 0) / 3;
    expect(err, `centre ${c} vs gradient ${want}`).toBeLessThan(25);
  }, 120_000);
});
