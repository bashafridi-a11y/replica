// Generates THIRD_PARTY_NOTICES.md: every third-party component shipped in or downloaded by Keepframe, with version,
// copyright holders and full licence text. npm packages are found by walking the lock files from what actually
// ships (the desktop main process and renderer bundle; the mobile app's runtime dependencies), and their own LICENSE
// files are used. Bundled programs and models use their upstream licence files at the exact versions built, kept in
// resources/LICENSES/vendor. Run: node scripts/notices.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.join(APP, '..');
const MOBILE = path.join(REPO, 'mobile');
const VENDOR = path.join(APP, 'resources', 'LICENSES', 'vendor');
const vendor = (f) => fs.readFileSync(path.join(VENDOR, f), 'utf8').replace(/\r\n/g, '\n').trim();

// ---------- npm: what ships ----------
const DESKTOP_ROOTS = [
  // main process (packaged node_modules)
  'onnxruntime-node',
  // renderer bundle (Vite)
  'react', 'react-dom', 'zustand', 'immer', '@mediapipe/tasks-vision', 'onnxruntime-web', '@huggingface/tokenizers',
];

/** The packages reachable from `roots` in a package-lock v3, with their install paths. */
function closure(root, roots) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages;
  const found = new Map(); // install path -> entry
  const resolve = (from, name) => {
    // node resolution: nearest node_modules up the tree
    let dir = from;
    for (;;) {
      const p = `${dir ? `${dir}/` : ''}node_modules/${name}`;
      if (lock[p]) return p;
      if (!dir) return null;
      const i = dir.lastIndexOf('/node_modules/');
      dir = i < 0 ? '' : dir.slice(0, i);
    }
  };
  const walk = (p) => {
    if (!p || found.has(p)) return;
    const e = lock[p];
    found.set(p, e);
    for (const d of Object.keys({ ...(e.dependencies ?? {}), ...(e.optionalDependencies ?? {}), ...(e.peerDependencies ?? {}) })) walk(resolve(p, d));
  };
  for (const r of roots) walk(resolve('', r));
  return [...found.entries()].map(([p, e]) => ({ dir: path.join(root, p), name: p.replace(/^.*node_modules\//, ''), version: e.version, license: e.license }));
}

const LICENSE_FILES = /^(licen[cs]e|copying|unlicense)(\.[a-z]+)?$/i;
const NOTICE_FILES = /^notice(\.[a-z]+)?$/i;

const MIT = (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const ISC = (holder) => `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
const APACHE = vendor('mediapipe-LICENSE.txt'); // the standard Apache License 2.0 text

// holders of projects whose sub-packages ship without their own licence file or author (from the projects' licences)
const KNOWN = [
  [/^(@react-native\/|metro($|-)|ob1$|hermes-|react-devtools-core$|babel-plugin-react-compiler$|react-native$)/, 'Meta Platforms, Inc. and affiliates.'],
  [/^(@expo\/|expo($|-))/, '2015-present 650 Industries, Inc. (aka Expo)'],
  [/^balanced-match$/, '2013 Julian Gruber'],
  [/^onnxruntime-/, 'Microsoft Corporation'],
  [/^@mediapipe\//, 'Google LLC (The MediaPipe Authors)'],
];
// these holders override a package.json author that is only the npm publisher
const OVERRIDE = /^(onnxruntime-|@mediapipe\/)/;
function holderOf(pkg) {
  const k = KNOWN.find(([re]) => re.test(pkg.name ?? ''));
  if (k && (!pkg.author || OVERRIDE.test(pkg.name ?? ''))) return k[1];
  const a = pkg.author;
  if (typeof a === 'string') return a.replace(/\s*[<(].*$/, '').trim();
  if (a?.name) return a.name;
  if (pkg.contributors?.length) return (pkg.contributors.map((c) => (typeof c === 'string' ? c : c.name)).filter(Boolean).slice(0, 3).join(', '));
  return `the ${pkg.name} authors`;
}

/** One npm package: its licence text (its own file, else the standard text with its author), copyright lines, NOTICE. */
function describe(p) {
  // optional per-platform builds (e.g. lightningcss-darwin-x64) that aren't installed here: same project, same
  // licence as the package they belong to
  if (!fs.existsSync(path.join(p.dir, 'package.json'))) {
    const base = p.name.replace(/-(android|darwin|linux|win32|freebsd|openbsd|sunos|aix|netbsd)-.*$/, '');
    const nm = p.dir.slice(0, p.dir.length - p.name.length);
    // the main package may be scoped like the platform build, or not (@noxcturnal/noxcturnal-linux-x64 → noxcturnal)
    for (const b of [base, base.replace(/^@[^/]+\//, '')]) {
      const baseDir = path.join(nm, b);
      if (b !== p.name && fs.existsSync(path.join(baseDir, 'package.json'))) return { ...describe({ ...p, dir: baseDir }), name: p.name, version: p.version };
    }
    const holder = holderOf({ name: base.replace(/^@[^/]+\//, '') === base ? base : base }) ;
    const text = /MIT/.test(p.license ?? '') ? MIT(holder) : /ISC/.test(p.license ?? '') ? ISC(holder) : /Apache-2\.0/.test(p.license ?? '') ? APACHE : `Licensed under ${p.license ?? 'an unknown licence'}.`;
    return { name: p.name, version: p.version, spdx: p.license ?? 'UNKNOWN', text, copyright: [`Copyright (c) ${holder}`], notice: '' };
  }
  const pj = JSON.parse(fs.readFileSync(path.join(p.dir, 'package.json'), 'utf8'));
  const files = fs.readdirSync(p.dir);
  let spdx = p.license ?? pj.license ?? (pj.licenses ?? []).map((l) => l.type ?? l).join(' OR ');
  if (typeof spdx === 'object') spdx = spdx.type;
  spdx = spdx || 'UNKNOWN';
  let lf = files.find((f) => LICENSE_FILES.test(f)) ? path.join(p.dir, files.find((f) => LICENSE_FILES.test(f))) : null;
  if (!lf) lf = findLicense(p.dir, 3); // some packages keep it in a subfolder (e.g. dist/third-party/LICENSE)
  let text = lf ? fs.readFileSync(lf, 'utf8').replace(/\r\n/g, '\n').trim() : '';
  if (!text) {
    // no licence file: the standard text of the licence it declares (for dual licences, the permissive choice)
    const pick = /MIT/.test(spdx) ? 'MIT' : /ISC/.test(spdx) ? 'ISC' : /Apache-2\.0/.test(spdx) ? 'Apache-2.0' : /0BSD/.test(spdx) ? 'ISC' : null;
    text = pick === 'MIT' ? MIT(holderOf(pj)) : pick === 'ISC' ? ISC(holderOf(pj)) : pick === 'Apache-2.0' ? APACHE : `Licensed under ${spdx}. See ${pj.homepage ?? `https://www.npmjs.com/package/${p.name}`}.`;
  }
  const copyright = copyrightLines(text);
  const nf = files.find((f) => NOTICE_FILES.test(f));
  const notice = nf ? fs.readFileSync(path.join(p.dir, nf), 'utf8').trim() : '';
  // known project holders win over what a licence file's appendix or a publisher field suggests
  const known = OVERRIDE.test(pj.name ?? '') ? [`Copyright (c) ${holderOf(pj)}`] : null;
  return { name: p.name, version: p.version, spdx, text, copyright: known ?? (copyright.length ? copyright : [`Copyright (c) ${holderOf(pj)}`]), notice };
}

/** The copyright lines of a licence text (not the licence's own wording about copyright). */
function copyrightLines(text) {
  return [...new Set(text.split('\n').map((l) => l.replace(/^\s*(\/\/|#|\*|;)?\s*/, '').trim()).filter((l) => /^(\(c\)|©|copyright\b)/i.test(l) && !/copyright (notice|holders?|owner|license|statement)\b|copyright and license|copyright law|you must retain|by the copyright|^\(c\) you/i.test(l)))];
}

function findLicense(dir, depth) {
  if (depth < 0) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const f = entries.find((e) => e.isFile() && LICENSE_FILES.test(e.name));
  if (f) return path.join(dir, f.name);
  for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules') { const r = findLicense(path.join(dir, e.name), depth - 1); if (r) return r; }
  return null;
}

const SKIP = (d) => d.name.startsWith('@types/');
const COPYLEFT = /(^|[^L])GPL|AGPL|SSPL|CC-BY-NC|BUSL/;

function npmSection(title, root, roots, intro) {
  const pkgs = closure(root, roots).filter((p) => !SKIP(p)).map(describe);
  // the same packages may be installed twice at different versions; list each version once
  const seen = new Set();
  const list = pkgs.filter((d) => (seen.has(`${d.name}@${d.version}`) ? false : seen.add(`${d.name}@${d.version}`))).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const problems = list.filter((d) => COPYLEFT.test(d.spdx) && !/OR (MIT|BSD|Apache|ISC)|(MIT|BSD|Apache|ISC)[^ ]* OR/.test(d.spdx));
  // group identical licence texts so each text is printed once
  const groups = new Map();
  for (const d of list) {
    const key = d.text.replace(/\s+/g, ' ');
    if (!groups.has(key)) groups.set(key, { text: d.text, members: [] });
    groups.get(key).members.push(d);
  }
  let out = `## ${title}\n\n${intro}\n\n${list.length} packages.\n\n| Package | Version | Licence | Copyright |\n| --- | --- | --- | --- |\n`;
  for (const d of list) out += `| ${d.name} | ${d.version} | ${d.spdx} | ${d.copyright.join('; ').replace(/\|/g, '\\|')} |\n`;
  out += '\n### Licence texts\n\n';
  let i = 0;
  for (const g of [...groups.values()].sort((a, b) => a.members[0].name.localeCompare(b.members[0].name))) {
    i++;
    out += `#### ${title.split(':')[0]} text ${i}: ${g.members.map((m) => `${m.name}@${m.version}`).join(', ')}\n\n\`\`\`\n${g.text}\n\`\`\`\n\n`;
    for (const m of g.members.filter((m) => m.notice)) out += `NOTICE for ${m.name}@${m.version}:\n\n\`\`\`\n${m.notice}\n\`\`\`\n\n`;
  }
  return { out, count: list.length, problems };
}

// ---------- programs, models and data ----------
const appVersion = (p) => JSON.parse(fs.readFileSync(path.join(APP, 'node_modules', p, 'package.json'), 'utf8')).version;
const electronVersion = appVersion('electron');
const electronLicense = fs.readFileSync(path.join(APP, 'node_modules', 'electron', 'dist', 'LICENSE'), 'utf8').trim();

const block = (t) => `\`\`\`\n${t}\n\`\`\`\n`;
const fontRows = fs.readdirSync(path.join(APP, 'node_modules', '@fontsource')).map((f) => {
  const dir = path.join(APP, 'node_modules', '@fontsource', f);
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lic = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8');
  return { name: `@fontsource/${f}`, version: pj.version, spdx: pj.license, holder: copyrightLines(lic).join('; ') || `Copyright ${lic.split('\n').map((l) => l.trim()).find(Boolean)}`, text: lic.replace(/\r\n/g, '\n').trim() };
});
const OFL = (() => {
  // the OFL body, without the font's own copyright line (shared by all fonts)
  const t = fontRows.find((f) => f.spdx === 'OFL-1.1').text;
  const i = t.indexOf('This Font Software is licensed under the SIL Open Font License');
  return i >= 0 ? t.slice(i) : t;
})();

const desktop = npmSection('Desktop app: npm packages', APP, DESKTOP_ROOTS, 'Packages compiled into the desktop app (renderer bundle) or shipped in its `node_modules` (main process). Development and test tools are not shipped and not listed.');
const mobilePkg = JSON.parse(fs.readFileSync(path.join(MOBILE, 'package.json'), 'utf8'));
const mobile = npmSection('Mobile app: npm packages', MOBILE, Object.keys(mobilePkg.dependencies), 'Packages reachable from the mobile app\'s runtime dependencies (iOS and Android). This deliberately errs on the side of including build-time helpers that Expo pulls in.');

const md = `# Third-party notices

Keepframe uses the open-source software, models and data listed below. Each is the property of its respective copyright holders and is used under the licence shown. This file is generated by \`app/scripts/notices.mjs\` from the project's lock files and the licence files of the exact versions shipped. Generated: ${new Date().toISOString().slice(0, 10)}.

Keepframe itself is proprietary software. Nothing here grants rights to Keepframe's own code.

## Contents

1. Programs bundled with the desktop app (FFmpeg, OpenH264, whisper.cpp, pocketsphinx, Electron)
2. Models bundled with the desktop app (Whisper, MediaPipe)
3. Components downloaded on request (Piper, espeak-ng, onnxruntime, voices, translation models, Whisper models)
4. Fonts
5. Desktop app: npm packages
6. Mobile app: npm packages
7. Mobile app: Android libraries

---

## 1. Programs bundled with the desktop app

### FFmpeg 7.1 (ffmpeg, ffprobe)
- Licence: **GNU Lesser General Public License v2.1 or later** (LGPL-2.1-or-later). Built with \`--disable-gpl --disable-nonfree\`: no GPL or non-free components are included.
- Copyright: the FFmpeg developers (https://ffmpeg.org).
- How it's used: as separate programs in the app's \`bin\` folder; Keepframe runs them and does not link to them. You may replace them with your own build of FFmpeg.
- Source code: FFmpeg 7.1 from https://ffmpeg.org/releases/ffmpeg-7.1.tar.xz, built with the configuration in \`app/scripts/ci/build-engines.sh\` of Keepframe's repository. A copy of the exact source used is available on request for at least three years from the date of distribution.

${block(vendor('ffmpeg-COPYING.LGPLv2.1.txt'))}
### OpenH264 2.5.0 (inside FFmpeg)
- Licence: BSD-2-Clause. Copyright Cisco Systems, Inc.

${block(vendor('openh264-LICENSE.txt'))}
### whisper.cpp v1.7.4 (whisper-cli)
- Licence: MIT.

${block(vendor('whisper.cpp-LICENSE.txt'))}
### pocketsphinx v5.0.3 and its en-US acoustic model
- Licence: BSD-style (Carnegie Mellon University).

${block(vendor('pocketsphinx-LICENSE.txt'))}
### Electron ${electronVersion} (including Chromium and Node.js)
- Licence: MIT (Electron). Chromium's and Node.js's own third-party licences are shipped with the app in \`LICENSES.chromium.html\`.

${block(electronLicense)}
---

## 2. Models bundled with the desktop app

### OpenAI Whisper model weights (ggml-base-q5_1, converted by the whisper.cpp project)
- Licence: MIT. Copyright (c) 2022 OpenAI.

${block(vendor('openai-whisper-LICENSE.txt'))}
### MediaPipe models: selfie segmenter, face landmarker, pose landmarker (lite); MediaPipe Tasks Vision
- Licence: Apache License 2.0. Copyright Google LLC.

${block(APACHE)}
---

## 3. Components downloaded on request

These are not part of the installer. Keepframe downloads them when you ask for the feature, and checks each file against a fixed SHA-256 fingerprint.

### Piper text to speech (2023.11.14-2) and piper-phonemize (2023.11.14-4)
- Licence: MIT. Copyright (c) 2022 Michael Hansen.
- Runs as a separate program.

${block(vendor('piper-LICENSE.md'))}
### espeak-ng (inside the Piper download)
- Licence: **GNU General Public License v3.0 or later** (GPL-3.0-or-later).
- How it's used: part of the separate Piper program, which Keepframe runs as its own process; Keepframe does not link to it.
- Source code: the complete corresponding source of the macOS build is published with it as \`piper-source-2023.11.14-2.tar.gz\` at https://github.com/bashafridi-a11y/replica/releases/tag/piper-2023.11.14-2-kf1. Upstream source: https://github.com/rhasspy/espeak-ng. The Windows and Linux builds are upstream's own releases: https://github.com/rhasspy/piper/releases/tag/2023.11.14-2.

${block(vendor('espeak-ng-COPYING.txt'))}
### ONNX Runtime (inside the Piper download, and used by Keepframe; see section 5)
- Licence: MIT. Copyright (c) Microsoft Corporation.

${block(MIT('Microsoft Corporation'))}
### Piper voices
Voice models: MIT (Piper voices, https://huggingface.co/rhasspy/piper-voices). Each voice was trained on a dataset with its own licence:

| Voice | Dataset | Dataset licence | Credit |
| --- | --- | --- | --- |
| Alba (British English) | https://datashare.ed.ac.uk/handle/10283/3270 | CC BY 4.0 | Alba voice data, Centre for Speech Technology Research, University of Edinburgh |
| Siwis (French) | https://datashare.is.ed.ac.uk/handle/10283/2353 | CC BY 4.0 | SIWIS French Speech Synthesis Database, University of Edinburgh |
| MLS (Dutch) | http://openslr.org/94/ | CC BY 4.0 | Multilingual LibriSpeech (V. Pratap et al., 2020) |
| Davefx (Spanish), Faber (Brazilian Portuguese), Fettah (Turkish) | https://github.com/NabuCasa/voice-datasets | CC0 1.0 | – |
| Ald (Mexican Spanish) | https://huggingface.co/datasets/rmcpantoja/Ald_Mexican_Spanish_speech_dataset | The Unlicense | – |
| Thorsten (German) | https://github.com/thorstenMueller/Thorsten-Voice | CC0 1.0 | Thorsten Müller |

CC BY 4.0: https://creativecommons.org/licenses/by/4.0/legalcode · CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/legalcode · The Unlicense: https://unlicense.org

### OPUS-MT translation models (Helsinki-NLP; ONNX conversions by Xenova)
- Licence: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/legalcode
- Credit: Jörg Tiedemann and Santhosh Thottingal, "OPUS-MT — Building open translation services for the World", Proceedings of the 22nd Annual Conference of the European Association for Machine Translation (EAMT 2020). Language Technology Research Group, University of Helsinki.
- Models: opus-mt-en-es, -en-fr, -en-de, -en-it, -en-id, -en-ROMANCE, -en-mul, -en-ar, -en-zh, -en-hi, -en-ru (https://huggingface.co/Helsinki-NLP, https://huggingface.co/Xenova).

### Whisper models (tiny, base, small; downloaded optionally)
- Licence: MIT. Copyright (c) 2022 OpenAI (see section 2). ggml conversions by the whisper.cpp project (MIT).

---

## 4. Fonts

Bundled fonts (packaged by Fontsource). Each font's licence is shown; the SIL Open Font License 1.1 text follows, and the Apache License 2.0 text is in section 2.

| Font package | Version | Licence | Copyright |
| --- | --- | --- | --- |
${fontRows.map((f) => `| ${f.name} | ${f.version} | ${f.spdx} | ${f.holder.replace(/\|/g, '\\|')} |`).join('\n')}

SIL Open Font License, Version 1.1:

${block(OFL)}
---

${desktop.out}---

${mobile.out}---

## 7. Mobile app: Android libraries

### AndroidX Media3 (media3-transformer, media3-effect, media3-common)
- Licence: Apache License 2.0. Copyright The Android Open Source Project.
- Source: https://github.com/androidx/media

The Apache License 2.0 text is reproduced in section 2.
`;

for (const out of [path.join(REPO, 'THIRD_PARTY_NOTICES.md'), path.join(APP, 'resources', 'LICENSES', 'THIRD_PARTY_NOTICES.md')]) fs.writeFileSync(out, md);
const problems = [...desktop.problems, ...mobile.problems];
console.log(`desktop packages: ${desktop.count}, mobile packages: ${mobile.count}, fonts: ${fontRows.length}, size: ${(md.length / 1e6).toFixed(2)} MB`);
if (problems.length) {
  console.log('copyleft or restrictive licences to review:');
  for (const p of problems) console.log(`  ${p.name}@${p.version}: ${p.spdx}`);
}
