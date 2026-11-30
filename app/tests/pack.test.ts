import crypto from 'crypto';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { listTar, packProject, unpackProject, writeTar } from '../electron/pack';
import { addAssets, clipFromAsset, newProject, placeClips } from '../shared/timeline';
import type { MediaAsset } from '../shared/types';

const OUT = path.join(__dirname, '.out', 'pack');
const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

describe('project packages', () => {
  it('round-trips a project and its media byte for byte, and system tar can read it', async () => {
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    const vid = path.join(OUT, 'clip with spaces.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', vid]);
    const lut = path.join(OUT, 'look.cube');
    fs.writeFileSync(lut, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    const a: MediaAsset = { id: 'ast_1', kind: 'video', path: vid, name: 'clip with spaces.mp4', durationMs: 2000, width: 320, height: 180, fps: 30, hasAudio: false, hasVideo: true, codec: 'h264', sizeBytes: 1, status: 'ok', proxyPath: '/elsewhere/p.mp4', filmstripPath: '/elsewhere/f.jpg' };
    let p = addAssets(newProject({ name: 'Trip', width: 1920, height: 1080, fps: 30 }), [a]);
    p = placeClips(p, [clipFromAsset(a)], 0);
    p = { ...p, luts: [{ id: 'lut_1', name: 'look', path: lut }] };
    const pkg = path.join(OUT, 'trip.reelpack');
    const seen: number[] = [];
    await packProject(p, pkg, (x) => seen.push(x));
    expect(seen[seen.length - 1]).toBeCloseTo(1);
    // standard tar tools understand it
    expect(execFileSync('tar', ['-tf', pkg]).toString().trim().split('\n')).toEqual(['reelwright.json', 'project.json', 'media/ast_1.mp4', 'luts/lut_1.cube']);
    const q = await unpackProject(pkg, path.join(OUT, 'projects'));
    expect(q.id).not.toBe(p.id);
    expect(q.name).toBe('Trip (imported)');
    expect(sha(q.assets[0].path)).toBe(sha(vid));
    expect(q.assets[0].proxyPath).toBeUndefined(); // derived files are remade on open
    expect(fs.readFileSync(q.luts![0].path, 'utf8')).toBe(fs.readFileSync(lut, 'utf8'));
    expect(q.tracks.flatMap((t) => t.clips)).toHaveLength(1);
  });

  it('refuses packages that try to write outside the project', async () => {
    const evil = path.join(OUT, 'evil.reelpack');
    // build a tar by hand with a traversal name using system tar
    const src = path.join(OUT, 'evil-src');
    fs.mkdirSync(path.join(src, 'media'), { recursive: true });
    fs.writeFileSync(path.join(src, 'reelwright.json'), '{}');
    fs.writeFileSync(path.join(src, 'project.json'), '{}');
    fs.writeFileSync(path.join(OUT, 'pwned.txt'), 'x');
    execFileSync('tar', ['-cf', evil, '-C', src, 'reelwright.json', 'project.json', '-C', OUT, '../pack/pwned.txt'].filter(Boolean), { stdio: 'ignore' });
    await expect(unpackProject(evil, path.join(OUT, 'projects'))).rejects.toThrow(/should not/);
    await expect(writeTar(path.join(OUT, 'x.tar'), [{ name: '../x', data: Buffer.from('a') }])).rejects.toThrow(/bad entry/);
    expect(listTar(evil).length).toBe(3);
  });
});
