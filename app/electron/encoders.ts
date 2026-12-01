// Which video encoders work on this computer, and the arguments for the app's own working files.
// Installers ship an LGPL ffmpeg: OpenH264 (Cisco, BSD) and hardware encoders, never x264/x265 (GPL).
import type { EncoderInfo } from '../shared/types';
import { FFMPEG, run } from './ffmpeg';

const HW: Record<string, { h264: string[]; hevc: string[] }> = {
  darwin: { h264: ['h264_videotoolbox'], hevc: ['hevc_videotoolbox'] },
  win32: { h264: ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf'], hevc: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf'] },
  linux: { h264: ['h264_nvenc', 'h264_qsv'], hevc: ['hevc_nvenc', 'hevc_qsv'] },
};

let encoderCache: Promise<EncoderInfo> | null = null;
/** Encoders that actually work on this machine (a 1-frame test encode each), hardware first. */
export function detectEncoders(): Promise<EncoderInfo> {
  encoderCache ??= (async () => {
    const works = async (enc: string) =>
      (await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.2', '-pix_fmt', 'yuv420p', '-c:v', enc, '-f', 'null', '-']).catch(() => ({ code: -1 }))).code === 0;
    const hw = HW[process.platform] ?? { h264: [], hevc: [] };
    const out: EncoderInfo = { h264: [], hevc: [] };
    for (const c of ['h264', 'hevc'] as const) {
      for (const e of hw[c]) if (await works(e)) out[c].push(e);
      // software fallbacks, best first. Installers ship an LGPL ffmpeg, which has OpenH264 (Cisco, BSD) but not x264/x265 (GPL)
      for (const sw of c === 'h264' ? ['libx264', 'libopenh264'] : ['libx265']) if (await works(sw)) {
        out[c].push(sw);
        break;
      }
    }
    return out;
  })();
  return encoderCache;
}

/** Working files: proxies for smooth preview, reversed/stabilised clips, background-removal mattes. */
export type WorkingFile = 'proxy' | 'variant' | 'matte';

/**
 * Encoder arguments for a working file. Always H.264, because the preview plays these in the built-in player.
 * x264 takes a quality target; OpenH264 and hardware encoders take a bitrate sized to the picture.
 */
export function workingFileArgs(enc: string, kind: WorkingFile, w: number, h: number, fps: number): string[] {
  const common = ['-g', '15', '-pix_fmt', 'yuv420p']; // short GOP so scrubbing is snappy
  if (enc === 'libx264') return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String({ proxy: 23, variant: 18, matte: 14 }[kind]), ...common];
  const bitsPerPixel = { proxy: 0.12, variant: 0.25, matte: 0.35 }[kind];
  const mbps = Math.max(1.5, (w * h * Math.max(1, fps) * bitsPerPixel) / 1e6);
  return ['-c:v', enc, '-b:v', `${mbps.toFixed(1)}M`, ...common, ...(enc === 'libopenh264' ? ['-allow_skip_frames', '0'] : [])];
}

/** The H.264 encoder for working files: software first (same result on every machine), then hardware. */
export async function workingEncoder(): Promise<string> {
  const { h264 } = await detectEncoders();
  const enc = h264.find((e) => e === 'libx264') ?? h264.find((e) => e === 'libopenh264') ?? h264[0];
  if (!enc) throw new Error('No H.264 encoder works on this computer, so Keepframe can\'t prepare this clip.');
  return enc;
}

export async function workingVideoArgs(kind: WorkingFile, w: number, h: number, fps: number): Promise<string[]> {
  return workingFileArgs(await workingEncoder(), kind, w, h, fps);
}
