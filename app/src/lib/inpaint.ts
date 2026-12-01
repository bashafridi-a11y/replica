// AI eraser, renderer side: runs LaMa (onnxruntime-web, WebAssembly, on this computer) on each frame of a clip and
// sends the repainted frames back to main, which saves a processed copy of the clip.
import type * as Ort from 'onnxruntime-web/wasm';
import { eraseKey, inpaintFrame, LAMA_SIZE } from '../../shared/inpaint';
import type { EraseArea } from '../../shared/erase';
import type { MediaAsset } from '../../shared/types';
import { api, mediaUrl } from './api';
import { t } from './i18n';

type Model = (image: Float32Array, mask: Float32Array) => Promise<Float32Array>;
let model: Promise<Model> | null = null;

/** Tests: a stand-in that fills with the average colour outside the mask. */
const stubModel: Model = async (image, mask) => {
  const n = LAMA_SIZE * LAMA_SIZE;
  const sum = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < n; i++) if (!mask[i]) { sum[0] += image[i]; sum[1] += image[n + i]; sum[2] += image[2 * n + i]; k++; }
  const out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) out.fill(sum[c] / Math.max(1, k), c * n, (c + 1) * n);
  return out;
};

function load(): Promise<Model> {
  model ??= (async () => {
    const st = await api.inpaintStatus();
    if (!st.ready) throw new Error(t("Download the AI eraser model first."));
    if (st.stub) return stubModel;
    const ort: typeof Ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = new URL('./ort/', window.location.href).href;
    ort.env.wasm.numThreads = 1; // no cross-origin isolation in the app, so no shared-memory threads
    const bytes = new Uint8Array(await (await fetch(mediaUrl(st.file!))).arrayBuffer());
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const maskName = session.inputNames.find((x) => /mask/i.test(x)) ?? session.inputNames[1];
    const imageName = session.inputNames.find((x) => x !== maskName) ?? session.inputNames[0];
    return async (image, mask) => {
      const r = await session.run({
        [imageName]: new ort.Tensor('float32', image, [1, 3, LAMA_SIZE, LAMA_SIZE]),
        [maskName]: new ort.Tensor('float32', mask, [1, 1, LAMA_SIZE, LAMA_SIZE]),
      });
      return r[session.outputNames[0]].data as Float32Array;
    };
  })();
  model.catch(() => (model = null));
  return model;
}

/** Repaint every frame of a clip's AI areas; returns the processed file and the key it was made for. */
export async function processClip(projectId: string, a: MediaAsset, areas: EraseArea[], onProgress: (p: number) => void, cancelled: () => boolean): Promise<{ key: string; file: string }> {
  // fast path: main runs the model natively (all cores, GPU where available)
  if (await api.inpaintNative()) {
    const off = api.onProgress((ch, p) => { if (ch === 'inpaint') onProgress(p); });
    const watch = setInterval(() => { if (cancelled()) void api.inpaintCancelNative(); }, 200);
    try {
      return await api.inpaintRunNative(projectId, a, areas);
    } catch (e) {
      throw cancelled() ? new Error('cancelled') : e;
    } finally {
      clearInterval(watch);
      off();
    }
  }
  const run = await load();
  const key = eraseKey(areas);
  const job = await api.inpaintBegin(projectId, a, key);
  try {
    let next = api.inpaintFrame(job.jobId, 0);
    for (let n = 0; n < job.frames; n++) {
      if (cancelled()) throw new Error('cancelled');
      const f = await next;
      if (n + 1 < job.frames) next = api.inpaintFrame(job.jobId, n + 1);
      if (!f) break;
      await inpaintFrame(f.data, f.w, f.h, areas, run);
      await api.inpaintWrite(job.jobId, f.data);
      onProgress((n + 1) / job.frames);
    }
    return { key, file: await api.inpaintFinish(job.jobId) };
  } catch (e) {
    await api.inpaintCancel(job.jobId).catch(() => {});
    throw e;
  }
}
