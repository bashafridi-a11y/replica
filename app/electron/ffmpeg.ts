import { spawn, SpawnOptions } from 'child_process';
import fs from 'fs';
import path from 'path';

function resolveBin(name: 'ffmpeg' | 'ffprobe'): string {
  const env = name === 'ffmpeg' ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  if (env) return env;
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  // packaged builds ship binaries in resources/bin
  const res = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (res) {
    const bundled = path.join(res, 'bin', exe);
    if (fs.existsSync(bundled)) return bundled;
  }
  return exe; // PATH
}

export const FFMPEG = () => resolveBin('ffmpeg');
export const FFPROBE = () => resolveBin('ffprobe');

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export function run(bin: string, args: string[], opts: SpawnOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, ...opts });
    const out: Buffer[] = [];
    let err = '';
    p.stdout?.on('data', (d: Buffer) => out.push(d));
    p.stderr?.on('data', (d: Buffer) => {
      err += d.toString();
      if (err.length > 20000) err = err.slice(-20000);
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err }));
  });
}
