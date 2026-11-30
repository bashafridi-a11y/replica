import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { buildExport, parseProgress } from '../shared/graph';
import { uid } from '../shared/timeline';
import { ExportProgress, ExportSettings, Project, TextLayer } from '../shared/types';
import { FFMPEG } from './ffmpeg';

export class Exporter {
  private jobs = new Map<string, { proc: ChildProcess; cancelled: boolean }>();
  constructor(private emit: (p: ExportProgress) => void) {}

  start(args: { project: Project; outPath: string; settings: ExportSettings; textLayers: TextLayer[]; workDir: string }): string {
    const jobId = uid('exp');
    const dir = path.join(args.workDir, jobId);
    fs.mkdirSync(dir, { recursive: true });
    const pngs = new Map<string, string>();
    for (const t of args.textLayers) {
      const f = path.join(dir, `${t.clipId.replace(/[^a-zA-Z0-9_]/g, '')}.png`);
      fs.writeFileSync(f, Buffer.from(t.png.replace(/^data:image\/png;base64,/, ''), 'base64'));
      pngs.set(t.clipId, f);
    }
    const plan = buildExport(args.project, args.settings, args.outPath, pngs);
    if (plan.missing.length) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new Error(`Media offline: ${plan.missing.join(', ')}. Relink it before exporting.`);
    }
    const tmpOut = path.join(path.dirname(args.outPath), `.${path.basename(args.outPath)}.part${path.extname(args.outPath) || '.mp4'}`);
    const ffArgs = [...plan.args.slice(0, -1), tmpOut];
    fs.writeFileSync(path.join(dir, 'filter.txt'), plan.filter);
    const proc = spawn(FFMPEG(), ffArgs, { windowsHide: true });
    const job = { proc, cancelled: false };
    this.jobs.set(jobId, job);
    let err = '';
    proc.stdout.on('data', (d: Buffer) => {
      const ms = parseProgress(d.toString());
      if (ms !== null) this.emit({ jobId, status: 'running', progress: Math.min(0.99, ms / plan.durationMs) });
    });
    proc.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-4000);
    });
    const cleanup = () => {
      this.jobs.delete(jobId);
      fs.rmSync(dir, { recursive: true, force: true });
    };
    proc.on('error', (e) => {
      cleanup();
      this.emit({ jobId, status: 'error', progress: 0, error: `Couldn't start ffmpeg: ${e.message}` });
    });
    proc.on('close', (code) => {
      cleanup();
      if (job.cancelled) {
        fs.rmSync(tmpOut, { force: true });
        this.emit({ jobId, status: 'cancelled', progress: 0 });
      } else if (code === 0) {
        fs.renameSync(tmpOut, args.outPath);
        this.emit({ jobId, status: 'done', progress: 1, outPath: args.outPath });
      } else {
        fs.rmSync(tmpOut, { force: true });
        const msg = /No space left/i.test(err) ? 'Not enough disk space.' : err.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited with ${code}`;
        this.emit({ jobId, status: 'error', progress: 0, error: msg });
      }
    });
    this.emit({ jobId, status: 'running', progress: 0 });
    return jobId;
  }

  cancel(jobId: string) {
    const j = this.jobs.get(jobId);
    if (!j) return;
    j.cancelled = true;
    j.proc.kill('SIGKILL');
  }
}
