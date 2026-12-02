// Renders the project's sound to a WAV with ffmpeg. Pure: builds the arguments only.

import { expandCompounds } from './compound';
import { avgSpeed, baseValue } from './anim';
import { audioSource, hasSound } from './frame';
import { assetOf, projectDuration } from './timeline';
import type { Clip, Easing, Keyframe, Project } from './types';

const sec = (ms: number) => (ms / 1000).toFixed(4);

/** ffmpeg expression for an easing of x (an expression in 0..1). Mirrors anim.ease(). */
function easeExpr(e: Easing, x: string): string {
  switch (e) {
    case 'easeIn': return `pow(${x},3)`;
    case 'easeOut': return `(1-pow(1-${x},3))`;
    case 'easeInOut': return `if(lt(${x},0.5),4*pow(${x},3),1-pow(-2*${x}+2,3)/2)`;
    case 'hold': return '0';
    default: return x;
  }
}

/** Piecewise keyframe expression in `t` (seconds from the clip start). Mirrors anim.keyValue(). */
export function keyframeExpr(kfs: Keyframe[]): string {
  const n = (v: number) => v.toFixed(5);
  let expr = n(kfs[kfs.length - 1].v);
  for (let i = kfs.length - 2; i >= 0; i--) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const x = `((t-${sec(a.t)})/${sec(Math.max(1, b.t - a.t))})`;
    const seg = `${n(a.v)}+${n(b.v - a.v)}*${easeExpr(a.ease, `clip(${x},0,1)`)}`;
    expr = `if(lt(t,${sec(b.t)}),${seg},${expr})`;
  }
  return `if(lt(t,${sec(kfs[0].t)}),${n(kfs[0].v)},${expr})`;
}

/** atempo accepts 0.5..100 per instance; chain for anything else. */
function tempoChain(r: number): string[] {
  const out: string[] = [];
  let x = r;
  while (x < 0.5) {
    out.push('atempo=0.5');
    x /= 0.5;
  }
  out.push(`atempo=${x.toFixed(5)}`);
  return out;
}

export interface AudioPlan {
  args: string[];
  durationMs: number;
  clips: number;
}

export function buildAudio(original: Project, outWav: string): AudioPlan {
  const project = expandCompounds(original); // compound clips play the clips inside them
  const total = Math.max(100, projectDuration(project));
  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];
  let n = 0;
  for (const track of project.tracks) {
    if (track.kind === 'text' || track.kind === 'effect') continue;
    for (const c of track.clips) {
      if (c.kind !== 'media') continue;
      const a = assetOf(project, c);
      if (!a || a.status === 'offline' || !hasSound(track, c, a)) continue;
      const volKfs = c.keyframes?.volume;
      if (!volKfs?.length && c.volume <= 0) continue;
      const src = audioSource(a, c);
      const r = avgSpeed(c.speed);
      const span = c.durationMs * r;
      inputs.push('-ss', sec(src.inMs), '-t', sec(span), '-i', src.file);
      const i = n++;
      // mono plays at full level in both ears, as the preview does (ffmpeg's default upmix is -3 dB)
      const up = a.channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=sample_fmts=fltp:channel_layouts=stereo';
      const parts = ['aresample=48000', up, 'aformat=sample_fmts=fltp:channel_layouts=stereo', `atrim=0:${sec(span)}`, 'asetpts=PTS-STARTPTS'];
      if (Math.abs(r - 1) > 1e-4) {
        if (c.speed?.keepPitch === false) parts.push(`asetrate=${Math.round(48000 * r)}`, 'aresample=48000');
        else parts.push(...tempoChain(r));
      }
      parts.push(`atrim=0:${sec(c.durationMs)}`, 'asetpts=PTS-STARTPTS');
      if (volKfs?.length) parts.push('asetnsamples=n=480:p=0'); // 10ms frames so the gain curve is smooth
      parts.push(volKfs?.length ? `volume=eval=frame:volume='${keyframeExpr(volKfs)}'` : `volume=${baseValue(c, 'volume').toFixed(4)}`);
      if (c.fadeInMs > 0) parts.push(`afade=t=in:st=0:d=${sec(c.fadeInMs)}`);
      if (c.fadeOutMs > 0) parts.push(`afade=t=out:st=${sec(c.durationMs - c.fadeOutMs)}:d=${sec(c.fadeOutMs)}`);
      if (c.startMs > 0) parts.push(`adelay=${Math.round(c.startMs)}:all=1`);
      // the original file's chosen track (iPhones may put an undecodable spatial track first); derived files have one
      filters.push(`[${i}:a:${src.file === a.path ? (a.audioStream ?? 0) : 0}]${parts.join(',')}[a${i}]`);
      labels.push(`a${i}`);
    }
  }
  if (labels.length === 0) filters.push(`anullsrc=r=48000:cl=stereo,atrim=0:${sec(total)}[aout]`);
  else
    filters.push(
      `${labels.map((l) => `[${l}]`).join('')}${labels.length > 1 ? `amix=inputs=${labels.length}:normalize=0:dropout_transition=0,` : ''}apad,atrim=0:${sec(total)}[aout]`,
    );
  return {
    args: ['-hide_banner', '-y', '-nostdin', '-loglevel', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[aout]', '-c:a', 'pcm_s16le', '-ar', '48000', outWav],
    durationMs: total,
    clips: labels.length,
  };
}

export type { Clip };
