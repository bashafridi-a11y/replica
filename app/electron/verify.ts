// Export safety: stall timeouts, output verification, loudness normalisation.
import type { Writable } from 'stream';
import { FFMPEG, FFPROBE, run } from './ffmpeg';

/** How long a decoder or encoder may make no progress before we call it stalled. */
export const STALL_MS = Number(process.env.KEEPFRAME_STALL_MS) || 20_000;

export class StallError extends Error {}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, reject) => {
      t = setTimeout(() => reject(new StallError(`${what} stopped responding for ${Math.round(ms / 1000)}s`)), ms);
    }),
  ]);
}

/** Write a buffer, waiting for 'drain' at most `ms`. */
export async function writeWithTimeout(stream: Writable, buf: Buffer, ms: number, what: string): Promise<void> {
  if (stream.write(buf)) return;
  await withTimeout(new Promise<void>((r) => stream.once('drain', () => r())), ms, what);
}

// ---------- loudness ----------

export const LOUDNESS_TARGETS = { social: -14, podcast: -16 } as const;

/** Integrated loudness (LUFS) and true peak of a file, or null if silent. */
export async function measureLoudness(file: string): Promise<{ lufs: number; peak: number } | null> {
  const r = await run(FFMPEG(), ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const i = [...r.stderr.matchAll(/I:\s+(-?[\d.]+|-inf) LUFS/g)].pop();
  const p = [...r.stderr.matchAll(/Peak:\s+(-?[\d.]+|-inf) dBFS/g)].pop();
  if (!i || i[1] === '-inf' || Number(i[1]) < -70) return null;
  return { lufs: Number(i[1]), peak: p && p[1] !== '-inf' ? Number(p[1]) : -99 };
}

/** Two-pass EBU R128 normalisation to `target` LUFS (true peak capped at -1.5 dBTP). */
export async function normalizeLoudness(input: string, output: string, target: number): Promise<void> {
  const base = `loudnorm=I=${target}:TP=-1.5:LRA=11`;
  const p1 = await run(FFMPEG(), ['-hide_banner', '-nostats', '-i', input, '-af', `${base}:print_format=json`, '-f', 'null', '-']);
  const json = /\{[\s\S]*?"target_offset"[\s\S]*?\}/.exec(p1.stderr);
  if (p1.code !== 0 || !json) throw new Error('Could not measure loudness');
  const m = JSON.parse(json[0]) as Record<string, string>;
  if (!Number.isFinite(Number(m.input_i))) {
    // silence: nothing to normalise
    const c = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-c', 'copy', output]);
    if (c.code !== 0) throw new Error('Could not copy audio');
    return;
  }
  const af = `${base}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary`;
  const p2 = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-af', af, '-ar', '48000', '-c:a', 'pcm_s16le', output]);
  if (p2.code !== 0) throw new Error('Loudness normalisation failed');
}

// ---------- verification ----------

export interface Expectation {
  format: 'mp4' | 'gif' | 'audio' | 'mov';
  durationMs: number;
  width?: number;
  height?: number;
  picture: boolean; // the rendered frames had visible content (not all black)
  sound: boolean; // the mix had sound
}

/**
 * Check the encoded file before telling the user it's done:
 * the right streams, the right length, not black when we rendered a picture, not silent when there was sound.
 * Returns a plain-language problem, or null when the file is good.
 */
export async function verifyExport(file: string, e: Expectation): Promise<string | null> {
  const r = await run(FFPROBE(), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  if (r.code !== 0) return 'The exported file could not be read back.';
  const info = JSON.parse(r.stdout.toString()) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration?: string } };
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  if (e.format !== 'audio' && !v) return 'The exported file has no picture.';
  if ((e.format === 'mp4' || e.format === 'mov') && !a) return 'The exported file has no sound track.';
  if (v && e.width && (v.width !== e.width || v.height !== e.height)) return `The exported picture is ${v.width}×${v.height}, expected ${e.width}×${e.height}.`;
  const dur = Number(info.format.duration ?? 0) * 1000;
  const tol = Math.max(250, e.durationMs * 0.02);
  if (!(Math.abs(dur - e.durationMs) <= tol)) return `The exported file is ${(dur / 1000).toFixed(1)}s long, expected ${(e.durationMs / 1000).toFixed(1)}s.`;

  if (v && e.picture) {
    // sample a few frames; all-black output from a visible timeline means the encoder failed silently
    let brightest = 0;
    for (const f of [0.25, 0.5, 0.75]) {
      const s = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-ss', ((dur * f) / 1000).toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=32:18,format=gray', '-f', 'rawvideo', 'pipe:1']);
      for (const b of s.stdout) brightest = Math.max(brightest, b);
    }
    if (brightest < 12) return 'The export came out black.';
  }
  if (a && e.sound) {
    const s = await run(FFMPEG(), ['-hide_banner', '-nostats', '-i', file, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-']);
    const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(s.stderr);
    if (!m || m[1] === '-inf' || Number(m[1]) < -70) return 'The export came out silent.';
  }
  return null;
}
