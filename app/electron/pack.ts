// Project packages: one .reelpack file (a plain ustar tar) with the project and its original media,
// to move an edit to another computer without an account or a cloud.
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { uid, validateProject } from '../shared/timeline';
import type { Project } from '../shared/types';

const BLOCK = 512;
export const PACKAGE_EXT = 'reelpack';

/** Names a package may contain. Anything else is refused on import (no paths outside the project). */
const SAFE = /^(reelwright\.json|project\.json|media\/[\w.-]{1,90}|luts\/[\w.-]{1,90})$/;

function octal(n: number, len: number): string {
  return n.toString(8).padStart(len - 1, '0') + '\0';
}

function header(name: string, size: number): Buffer {
  const h = Buffer.alloc(BLOCK, 0);
  h.write(name, 0, 100, 'utf8');
  h.write(octal(0o644, 8), 100, 'ascii');
  h.write(octal(0, 8), 108, 'ascii');
  h.write(octal(0, 8), 116, 'ascii');
  if (size < 8 ** 11) h.write(octal(size, 12), 124, 'ascii');
  else {
    // GNU base-256 for files of 8 GB and up
    h[124] = 0x80;
    let v = BigInt(size);
    for (let i = 135; i > 124; i--) {
      h[i] = Number(v & 0xffn);
      v >>= 8n;
    }
  }
  h.write(octal(Math.floor(Date.now() / 1000), 12), 136, 'ascii');
  h.write('        ', 148, 'ascii'); // checksum placeholder
  h.write('0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  return h;
}

function readSize(h: Buffer): number {
  if (h[124] & 0x80) {
    let v = 0n;
    for (let i = 125; i < 136; i++) v = (v << 8n) | BigInt(h[i]);
    return Number(v);
  }
  return parseInt(h.toString('ascii', 124, 136).replace(/\0.*$/, '').trim() || '0', 8);
}

export interface Entry {
  name: string;
  file?: string; // copy from disk
  data?: Buffer; // or inline
}

export async function writeTar(out: string, entries: Entry[], onProgress?: (p: number) => void): Promise<void> {
  const total = entries.reduce((n, e) => n + (e.data?.length ?? fs.statSync(e.file!).size), 0) || 1;
  let done = 0;
  const fd = fs.openSync(out, 'w');
  try {
    for (const e of entries) {
      if (!SAFE.test(e.name)) throw new Error(`bad entry name ${e.name}`);
      const size = e.data?.length ?? fs.statSync(e.file!).size;
      fs.writeSync(fd, header(e.name, size));
      if (e.data) fs.writeSync(fd, e.data);
      else {
        const ws = fs.createWriteStream('', { fd, autoClose: false });
        const rs = fs.createReadStream(e.file!);
        rs.on('data', (c) => {
          done += c.length;
          onProgress?.(done / total);
        });
        await pipeline(rs, ws);
      }
      if (e.data) done += size;
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;
      if (pad) fs.writeSync(fd, Buffer.alloc(pad));
      onProgress?.(done / total);
    }
    fs.writeSync(fd, Buffer.alloc(BLOCK * 2));
  } finally {
    fs.closeSync(fd);
  }
}

/** Entries of a tar on disk: name, data offset and size (nothing is read into memory). */
export function listTar(file: string): { name: string; offset: number; size: number }[] {
  const fd = fs.openSync(file, 'r');
  const out: { name: string; offset: number; size: number }[] = [];
  try {
    const end = fs.fstatSync(fd).size;
    const h = Buffer.alloc(BLOCK);
    let pos = 0;
    while (pos + BLOCK <= end) {
      fs.readSync(fd, h, 0, BLOCK, pos);
      if (h.every((b) => b === 0)) break;
      const name = h.toString('utf8', 0, 100).replace(/\0.*$/s, '');
      const size = readSize(h);
      if (h[156] === 0x30 || h[156] === 0) out.push({ name, offset: pos + BLOCK, size });
      pos += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}

async function extract(file: string, e: { offset: number; size: number }, dest: string) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (e.size === 0) return fs.writeFileSync(dest, '');
  await pipeline(fs.createReadStream(file, { start: e.offset, end: e.offset + e.size - 1 }), fs.createWriteStream(dest));
}

/** Write a project and the files it uses into one package. Derived files are left out and remade on open. */
export async function packProject(p: Project, out: string, onProgress?: (p: number) => void): Promise<void> {
  const copy: Project = structuredClone(p);
  const entries: Entry[] = [];
  for (const a of copy.assets) {
    if (!fs.existsSync(a.path)) throw new Error(`"${a.name}" is missing. Relink it before packaging.`);
    const name = `media/${a.id}${path.extname(a.path).toLowerCase().replace(/[^\w.]/g, '')}`;
    entries.push({ name, file: a.path });
    a.path = name;
    delete a.proxyPath;
    delete a.filmstripPath;
    delete a.filmstripTiles;
    delete a.waveformPath;
    a.variants = {};
    a.pendingVariants = [];
    a.status = 'processing';
  }
  for (const l of copy.luts ?? []) {
    if (!fs.existsSync(l.path)) continue;
    const name = `luts/${l.id}.cube`;
    entries.push({ name, file: l.path });
    l.path = name;
  }
  entries.unshift(
    { name: 'reelwright.json', data: Buffer.from(JSON.stringify({ format: 'reelwright-package', version: 1 })) },
    { name: 'project.json', data: Buffer.from(JSON.stringify(copy)) },
  );
  const tmp = `${out}.part`;
  await writeTar(tmp, entries, onProgress);
  fs.renameSync(tmp, out);
}

/** Unpack into a new project folder. Returns the new project (new id, paths pointing at the unpacked media). */
export async function unpackProject(file: string, projectsRoot: string, onProgress?: (p: number) => void): Promise<Project> {
  const entries = listTar(file);
  const bad = entries.find((e) => !SAFE.test(e.name));
  if (bad) throw new Error('This package contains files it should not. It was not opened.');
  const manifest = entries.find((e) => e.name === 'reelwright.json');
  const pj = entries.find((e) => e.name === 'project.json');
  if (!manifest || !pj) throw new Error('That is not a project package.');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(pj.size);
  fs.readSync(fd, buf, 0, pj.size, pj.offset);
  fs.closeSync(fd);
  const p = validateProject(JSON.parse(buf.toString('utf8')));
  const id = uid('prj');
  const dir = path.join(projectsRoot, id);
  const total = entries.reduce((n, e) => n + e.size, 0) || 1;
  let done = 0;
  for (const e of entries) {
    if (e.name === 'reelwright.json' || e.name === 'project.json') continue;
    await extract(file, e, path.join(dir, e.name));
    done += e.size;
    onProgress?.(done / total);
  }
  const abs = (rel: string) => path.join(dir, rel);
  return {
    ...p,
    id,
    name: `${p.name} (imported)`,
    assets: p.assets.map((a) => ({ ...a, path: abs(a.path) })),
    luts: (p.luts ?? []).map((l) => ({ ...l, path: abs(l.path) })),
  };
}
