// Renders every frame with the same WebGL compositor as the preview and streams it to main.
import { describeFrame, sourceKey } from '../../shared/frame';
import { getTrack, loadTrack } from './landmarks';
import type { ExportSettings, Project } from '../../shared/types';
import { api } from './api';
import { t } from './i18n';
import { ensureFonts } from './fonts';
import { loadGlyphs } from './text';
import { Compositor, matteKey } from './gl/compositor';

export interface ExportHandle {
  cancel(): void;
}

const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export async function runExport(
  project: Project,
  outPath: string,
  settings: ExportSettings,
  onProgress: (p: number, info: { encoder: string; fps: number }) => void,
  handle: { cancelled: boolean },
): Promise<{ outPath: string; encoder: string }> {
  await ensureFonts();
  await loadGlyphs(project.tracks.flatMap((tr_) => tr_.clips).filter((c) => c.text).map((c) => c.text!));
  const job = await api.exportBegin({ project, outPath, settings: { ...settings, chapterIntro: t('Intro') } });
  if (job.frames === 0) {
    // audio only
    onProgress(0.5, { encoder: job.encoder, fps: 0 });
    return { outPath: await api.exportFinish(job.jobId), encoder: job.encoder };
  }
  const canvas = document.createElement('canvas');
  const comp = new Compositor(canvas);
  try {
    comp.setSize(job.width, job.height, project.canvas.width);
    await comp.prepare(project);
    // face retouch / body shape: every landmark track in the project, loaded before the first frame
    await Promise.all(project.assets.flatMap((a) => [a.variants?.face, a.variants?.pose]).filter((f): f is string => !!f).map(loadTrack));
    const buf = new Uint8Array(job.width * job.height * 4);
    const t0 = performance.now();
    let next = api.exportFrame(job.jobId, 0);
    for (let n = 0; n < job.frames; n++) {
      if (handle.cancelled) throw new Error('cancelled');
      const layers = await next;
      if (n + 1 < job.frames) next = api.exportFrame(job.jobId, n + 1); // decode ahead while we render
      const desc = describeFrame(project, (n * 1000) / settings.fps);
      comp.render(desc, project, { media: (l) => layers[sourceKey(l)] ?? null, matte: (l) => layers[matteKey(l)] ?? null, track: (f) => getTrack(f) }, false);
      comp.readPixels(buf);
      await api.exportWrite(job.jobId, buf);
      if (n % 5 === 0) onProgress(n / job.frames, { encoder: job.encoder, fps: (n + 1) / ((performance.now() - t0) / 1000) });
    }
    const out = await api.exportFinish(job.jobId);
    return { outPath: out, encoder: job.encoder };
  } catch (e) {
    await api.exportCancel(job.jobId).catch(() => {});
    throw new Error(clean(e));
  } finally {
    comp.dispose();
  }
}
