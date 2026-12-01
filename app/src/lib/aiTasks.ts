// The AI tab's tasks, as steps the batch runner can call one after another. All offline.
import { buildShort, findMoments, SHORT_ASPECTS, SHORT_LENGTHS, type Moment, type ShortAspect, type ShortLength } from '../../shared/shorts';
import { assetOf, mainTrack } from '../../shared/timeline';
import { transcriptWords } from '../../shared/transcript';
import type { Project } from '../../shared/types';
import * as A from './actions';
import { api } from './api';
import { loadPeaks } from './peaks';
import { beatGrid, beatPeriod, bpm } from '../../shared/beats';
import { useStore } from './store';
import { t } from './i18n';

const P = () => useStore.getState().project!;

/** Captions for the open project, made with the best ready engine; false if there already were some. */
export async function ensureCaptions(style = 'pop'): Promise<boolean> {
  if (transcriptWords(P()).length) return false;
  const engines = await api.captionEngines();
  const engine = engines.find((e) => e.ready && e.languages === 'many') ?? engines.find((e) => e.ready);
  if (!engine) throw new Error(t("No caption engine is ready. Open the Captions tab to download one."));
  const { lines, events, language } = await api.transcribe({ project: P(), engine: engine.id, language: 'auto', includeMusic: false });
  if (!lines.length) throw new Error(t("No speech was found in this video."));
  A.setCaptionTrack(lines, style, undefined, events, language);
  return true;
}

/** Reframe every main-track video clip of a project that doesn't fill its frame. */
export async function reframeAll(p: Project): Promise<{ project: Project; clips: number }> {
  let out = p;
  let clips = 0;
  for (const c of mainTrack(p).clips) {
    if (assetOf(p, c)?.kind !== 'video') continue;
    const r = await A.planReframe(out, c.id);
    if (typeof r === 'string') continue;
    out = A.withReframe(out, c.id, r);
    clips++;
  }
  return { project: out, clips };
}

/** Loudness of a timeline range, from the waveform peaks of the main track's media (0..255). */
export async function timelineEnergy(p: Project): Promise<((a: number, b: number) => number) | undefined> {
  const main = mainTrack(p).clips;
  const peaks = new Map<string, Uint8Array>();
  for (const c of main) {
    const a = assetOf(p, c);
    if (a?.waveformPath && !peaks.has(a.id)) peaks.set(a.id, await loadPeaks(a.waveformPath).catch(() => new Uint8Array()));
  }
  if (![...peaks.values()].some((d) => d.length)) return undefined;
  return (a, b) => {
    let sum = 0;
    let n = 0;
    for (const c of main) {
      const lo = Math.max(a, c.startMs);
      const hi = Math.min(b, c.startMs + c.durationMs);
      const d = c.assetId ? peaks.get(c.assetId) : undefined;
      if (hi <= lo || !d?.length) continue;
      for (let tr_ = lo; tr_ < hi; tr_ += 10) {
        const i = Math.floor((c.inMs + (tr_ - c.startMs)) / 10);
        if (i < d.length) {
          sum += d[i];
          n++;
        }
      }
    }
    return n ? sum / n : 0;
  };
}

export async function shortMoments(p: Project, count: number, length: ShortLength): Promise<Moment[]> {
  const { minMs, maxMs } = SHORT_LENGTHS[length];
  return findMoments(p, { count, minMs, maxMs }, await timelineEnergy(p));
}

/** Each moment as its own project, reframed to follow the speaker and saved. The open project is not changed. */
export async function makeShorts(src: Project, moments: Moment[], aspect: ShortAspect, tighten: (p: Project) => Project, onProgress: (done: number) => void): Promise<{ id: string; name: string; durationMs: number }[]> {
  const size = SHORT_ASPECTS[aspect];
  const made: { id: string; name: string; durationMs: number }[] = [];
  for (const [i, m] of moments.entries()) {
    const base = await api.createProject({ name: t("{name} – short {v1}", { name: src.name, v1: i + 1 }), ...size, fps: src.canvas.fps });
    let s = buildShort(src, m, size, { id: base.id, name: base.name });
    s = tighten(s);
    s = (await reframeAll(s)).project;
    await api.saveProject(s);
    made.push({ id: s.id, name: s.name, durationMs: Math.max(...s.tracks.flatMap((tr_) => tr_.clips.map((c) => c.startMs + c.durationMs)), 0) });
    onProgress(i + 1);
  }
  return made;
}

/** Leave this project (it is saved first) and open another. */
export async function openOther(id: string) {
  await api.saveProject(P());
  const p = await api.loadProject(id);
  useStore.getState().open(p);
}

/** The music's beats (ms into the song), from its waveform. */
export async function musicBeats(a: import('../../shared/types').MediaAsset): Promise<{ beats: number[]; bpm: number | null }> {
  if (!a.waveformPath) throw new Error(t('Waveform still processing, try again in a moment'));
  const peaks = await loadPeaks(a.waveformPath);
  const period = beatPeriod(peaks);
  return { beats: beatGrid(peaks, a.durationMs), bpm: period ? bpm(period) : null };
}
