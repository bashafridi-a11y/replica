// Builds the ffmpeg command for an export from a project. Pure: no I/O.

import { exportSize, placeMedia, rotatedBounds } from './layout';
import { assetOf, projectDuration } from './timeline';
import { ExportSettings, Project, TextLayer } from './types';

export interface ExportPlan {
  args: string[]; // everything after `ffmpeg`, output path last
  filter: string;
  durationMs: number;
  width: number;
  height: number;
  missing: string[]; // asset names that are offline
}

const sec = (ms: number) => (ms / 1000).toFixed(3);
const CRF = { low: 28, recommended: 21, high: 17 } as const;

/** ffmpeg colour from #rrggbb */
const ffColor = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `0x${hex.slice(1)}` : 'black');

export function buildExport(
  project: Project,
  settings: ExportSettings,
  outPath: string,
  textPngPaths: Map<string, string>, // clipId -> png path on disk
): ExportPlan {
  const { canvas } = project;
  const total = Math.max(100, projectDuration(project));
  const out = exportSize(canvas, settings.height);
  const fps = settings.fps;
  const inputs: string[] = [];
  const filters: string[] = [];
  const audioLabels: string[] = [];
  const missing: string[] = [];
  let n = 0;
  let videoChain = 'base';

  filters.push(`color=c=${ffColor(canvas.background)}:s=${canvas.width}x${canvas.height}:r=${fps}:d=${sec(total)},format=rgba[base]`);

  let overlayIdx = 0;
  const overlay = (label: string, x: number, y: number, startMs: number, endMs: number) => {
    const next = `ov${overlayIdx++}`;
    filters.push(
      `[${videoChain}][${label}]overlay=x=${Math.round(x)}:y=${Math.round(y)}:eof_action=pass:format=auto:enable='between(t,${sec(startMs)},${sec(endMs - 1)})'[${next}]`,
    );
    videoChain = next;
  };

  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const end = clip.startMs + clip.durationMs;
      if (clip.kind === 'text') {
        if (track.hidden) continue;
        const png = textPngPaths.get(clip.id);
        if (!png) continue;
        inputs.push('-loop', '1', '-framerate', String(fps), '-t', sec(clip.durationMs), '-i', png);
        const i = n++;
        filters.push(`[${i}:v]format=rgba,setpts=PTS-STARTPTS+${sec(clip.startMs)}/TB[t${i}]`);
        overlay(`t${i}`, 0, 0, clip.startMs, end);
        continue;
      }
      const a = assetOf(project, clip);
      if (!a) continue;
      if (a.status === 'offline') {
        missing.push(a.name);
        continue;
      }
      const audioOnly = track.kind === 'audio' || clip.audioOnly || a.kind === 'audio';
      const wantVideo = !audioOnly && a.hasVideo && !track.hidden;
      const wantAudio = a.hasAudio && a.kind !== 'image' && !track.muted && clip.volume > 0;
      if (!wantVideo && !wantAudio) continue;

      if (a.kind === 'image') inputs.push('-loop', '1', '-framerate', String(fps), '-t', sec(clip.durationMs), '-i', a.path);
      else inputs.push('-ss', sec(clip.inMs), '-t', sec(clip.durationMs), '-i', a.path);
      const i = n++;

      if (wantVideo) {
        const pl = placeMedia(canvas, a.width, a.height, clip);
        const parts = [`fps=${fps}`, 'setpts=PTS-STARTPTS'];
        if (pl.sx || pl.sy || pl.sw !== a.width || pl.sh !== a.height) parts.push(`crop=${pl.sw}:${pl.sh}:${pl.sx}:${pl.sy}`);
        parts.push(`scale=${pl.w}:${pl.h}:flags=bicubic`, 'setsar=1', 'format=rgba');
        if (pl.flipH) parts.push('hflip');
        if (pl.flipV) parts.push('vflip');
        let bw = pl.w;
        let bh = pl.h;
        if (pl.rotation % 360 !== 0) {
          const rb = rotatedBounds(pl.w, pl.h, pl.rotation);
          bw = rb.w;
          bh = rb.h;
          const rad = ((pl.rotation * Math.PI) / 180).toFixed(6);
          parts.push(`rotate=${rad}:ow=${bw}:oh=${bh}:c=none`);
        }
        if (clip.opacity < 1) parts.push(`colorchannelmixer=aa=${clip.opacity.toFixed(3)}`);
        parts.push(`setpts=PTS+${sec(clip.startMs)}/TB`);
        filters.push(`[${i}:v]${parts.join(',')}[v${i}]`);
        overlay(`v${i}`, pl.cx - bw / 2, pl.cy - bh / 2, clip.startMs, end);
      }

      if (wantAudio) {
        const d = clip.durationMs;
        const parts = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', `atrim=0:${sec(d)}`, 'asetpts=PTS-STARTPTS', `volume=${clip.volume.toFixed(3)}`];
        if (clip.fadeInMs > 0) parts.push(`afade=t=in:st=0:d=${sec(clip.fadeInMs)}`);
        if (clip.fadeOutMs > 0) parts.push(`afade=t=out:st=${sec(d - clip.fadeOutMs)}:d=${sec(clip.fadeOutMs)}`);
        if (clip.startMs > 0) parts.push(`adelay=${Math.round(clip.startMs)}:all=1`);
        filters.push(`[${i}:a]${parts.join(',')}[a${i}]`);
        audioLabels.push(`a${i}`);
      }
    }
  }

  filters.push(`[${videoChain}]scale=${out.w}:${out.h}:flags=lanczos,format=yuv420p[vout]`);
  if (audioLabels.length === 0) {
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=0:${sec(total)}[aout]`);
  } else if (audioLabels.length === 1) {
    filters.push(`[${audioLabels[0]}]apad,atrim=0:${sec(total)}[aout]`);
  } else {
    filters.push(
      `${audioLabels.map((l) => `[${l}]`).join('')}amix=inputs=${audioLabels.length}:normalize=0:dropout_transition=0,apad,atrim=0:${sec(total)}[aout]`,
    );
  }

  const filter = filters.join(';\n');
  const args = [
    '-hide_banner',
    '-y',
    '-nostdin',
    '-progress',
    'pipe:1',
    '-loglevel',
    'error',
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-t',
    sec(total),
    '-r',
    String(fps),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(CRF[settings.quality]),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    outPath,
  ];
  return { args, filter, durationMs: total, width: out.w, height: out.h, missing };
}

/** Parse `-progress` output; returns ms rendered so far, or null. */
export function parseProgress(chunk: string): number | null {
  const m = [...chunk.matchAll(/out_time_us=(\d+)/g)].pop() ?? [...chunk.matchAll(/out_time_ms=(\d+)/g)].pop();
  return m ? Math.round(Number(m[1]) / 1000) : null;
}

export type { TextLayer };
