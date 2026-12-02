// Shot changes in a video, found by ffmpeg's scene score on a small copy of the picture (fast; same timing).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseSceneTimes } from '../shared/scenes';
import type { MediaAsset } from '../shared/types';
import { FFMPEG, run } from './ffmpeg';

/** Source times (ms) where the picture changes shot. `threshold`: 0..1, how different consecutive frames must be. */
export async function detectScenes(a: MediaAsset, threshold = 0.3): Promise<number[]> {
  if (a.kind !== 'video') return [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-scenes-'));
  const out = path.join(dir, 'scenes.txt');
  try {
    // the metadata filter writes to a file: ffmpeg's log is capped, and long videos have many changes
    const file = a.proxyPath && fs.existsSync(a.proxyPath) ? a.proxyPath : a.path;
    const esc = out.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    const r = await run(FFMPEG(), ['-hide_banner', '-nostats', '-i', file, '-an', '-sn', '-vf', `scale=160:-2,select='gt(scene,${threshold})',metadata=print:file='${esc}'`, '-f', 'null', '-']);
    if (r.code !== 0) throw new Error(`Couldn't analyse the video: ${r.stderr.trim().split('\n').pop()}`);
    return fs.existsSync(out) ? parseSceneTimes(fs.readFileSync(out, 'utf8')) : [];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
