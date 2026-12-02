// Offline AI voices with Piper (MIT). Piper and its pronunciation helper espeak-ng (GPL-3.0) are a separate program,
// downloaded on first use and run as its own process; they are not part of the installer. The macOS build comes from
// this project's own release (built from source in .github/workflows/piper.yml, because upstream's macOS downloads
// don't run); Windows and Linux use upstream's release. Voices come from rhasspy/piper-voices. Every download is
// checked against the SHA-256 written here.
import { app, net } from 'electron';
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { FFMPEG, run } from './ffmpeg';

const PIPER_TAG = '2023.11.14-2';
const OWN_RELEASE = 'https://github.com/bashafridi-a11y/replica/releases/download/piper-2023.11.14-2-kf1';
const UPSTREAM = `https://github.com/rhasspy/piper/releases/download/${PIPER_TAG}`;
const VOICES = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0';

interface Build {
  url: string;
  sha256: string;
  mb: number;
}
// macOS hashes are filled in from the CI build (piper voices workflow); an empty hash refuses the download
const BUILDS: Record<string, Build> = {
  'darwin-x64': { url: `${OWN_RELEASE}/piper_macos_x64.tar.gz`, sha256: '', mb: 25 },
  'darwin-arm64': { url: `${OWN_RELEASE}/piper_macos_aarch64.tar.gz`, sha256: '', mb: 25 },
  'linux-x64': { url: `${UPSTREAM}/piper_linux_x86_64.tar.gz`, sha256: 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992', mb: 26 },
  'linux-arm64': { url: `${UPSTREAM}/piper_linux_aarch64.tar.gz`, sha256: 'fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb', mb: 26 },
  'win32-x64': { url: `${UPSTREAM}/piper_windows_amd64.zip`, sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea', mb: 22 },
};

export interface PiperVoice {
  id: string; // e.g. en_US-lessac-medium
  path: string; // under VOICES: lang/locale/name/quality
  name: string;
  lang: string; // BCP 47
  mb: number;
  onnx: string; // sha256
  json: string;
}
/** The voices offered (checked in CI: they download and speak). Hashes from the CI log. */
export const PIPER_VOICES: PiperVoice[] = [
  { id: 'en_US-lessac-medium', path: 'en/en_US/lessac/medium', name: 'Lessac (US English)', lang: 'en-US', mb: 63, onnx: '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f', json: 'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0' },
  { id: 'en_US-ryan-medium', path: 'en/en_US/ryan/medium', name: 'Ryan (US English)', lang: 'en-US', mb: 63, onnx: 'abf4c274862564ed647ba0d2c47f8ee7c9b717d27bdad9219100eb310db4047a', json: '44034c056cb15681b2ad494307c7f3f2e4499d1253c700c711fa0a4607ffe78d' },
  { id: 'en_GB-alba-medium', path: 'en/en_GB/alba/medium', name: 'Alba (British English)', lang: 'en-GB', mb: 63, onnx: '401369c4a81d09fdd86c32c5c864440811dbdcc66466cde2d64f7133a66ad03b', json: 'aa965a2f02ecced632c2694e1fc72bbff6d65f265fab567ca945918c73dd89f4' },
  { id: 'es_ES-davefx-medium', path: 'es/es_ES/davefx/medium', name: 'Davefx (Spain)', lang: 'es-ES', mb: 63, onnx: '6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917', json: '0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842' },
  { id: 'es_MX-ald-medium', path: 'es/es_MX/ald/medium', name: 'Ald (Mexico)', lang: 'es-MX', mb: 63, onnx: '019b3803293c93e34a206dd2e53a3889209a514e786fd7144f7b70196c579b63', json: 'efab736e62e5321dd5d063d1b46e63c59ce655419816355b81d025c1a8d6b03c' },
  { id: 'pt_BR-faber-medium', path: 'pt/pt_BR/faber/medium', name: 'Faber (Brazil)', lang: 'pt-BR', mb: 63, onnx: '858555e3a064209c57088fe6bd70c4c3dc54d03eaa00c45d5ecaf43a33f95aa7', json: '7e694de195ae3fc36dd732c445eb04fb49b649854893cb5506b978f0d50a1d6f' },
  { id: 'fr_FR-siwis-medium', path: 'fr/fr_FR/siwis/medium', name: 'Siwis (France)', lang: 'fr-FR', mb: 63, onnx: '641d1ab097da2b81128c076810edb052b385decc8be3381814802a64a73baf99', json: '39479916c2db192b5ac9764daddd0c744d83e023ad890c6976c0633ae4df8959' },
  { id: 'de_DE-thorsten-medium', path: 'de/de_DE/thorsten/medium', name: 'Thorsten (German)', lang: 'de-DE', mb: 63, onnx: '7e64762d8e5118bb578f2eea6207e1a35a8e0c30595010b666f983fc87bb7819', json: '974adee790533adb273a1ac88f49027d2a1b8f0f2cf4905954a4791e79264e85' },
  { id: 'it_IT-paola-medium', path: 'it/it_IT/paola/medium', name: 'Paola (Italian)', lang: 'it-IT', mb: 63, onnx: '6fc918b5a0ea6137382833dddfa567bffbe6a5060c02043c87192ee59c04210c', json: 'aea19c0a7fce29fbc359b93f10e7902854401e4c95ae2ea328ae516b15d296cf' },
  { id: 'ar_JO-kareem-medium', path: 'ar/ar_JO/kareem/medium', name: 'Kareem (Arabic)', lang: 'ar', mb: 63, onnx: '9e95cab07b679da603bba17c4dec7ab3111320571964ee95c0379603c086491e', json: 'ea6d9b9d9076dbdb6bf5c98c6a141ef154959d2359709b37855727964e7d6c4d' },
  { id: 'zh_CN-huayan-medium', path: 'zh/zh_CN/huayan/medium', name: 'Huayan (Mandarin)', lang: 'zh-CN', mb: 63, onnx: '9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d', json: 'd521dc45504a8ccc99e325822b35946dd701840bfb07e3dbb31a40929ed6a82b' },
  { id: 'hi_IN-pratham-medium', path: 'hi/hi_IN/pratham/medium', name: 'Pratham (Hindi)', lang: 'hi-IN', mb: 63, onnx: '169964b0871667f6793416d4b35e97357a68ba1ad01df8580c28048989ee7693', json: 'b68edd2cd7950dd436314013b7cd12e9699e5a3f6fe5af5af94294cf6aa7b9fd' },
  { id: 'ru_RU-irina-medium', path: 'ru/ru_RU/irina/medium', name: 'Irina (Russian)', lang: 'ru-RU', mb: 63, onnx: '8ff38212d23da300bbe3705c645e6e5b9475f0bfde01558eb17813e22acaaaaa', json: 'c2ec28bb38e2b59e93b959b3e40348c1afebbd272f30fed5d41205d08e98a9d7' },
  { id: 'tr_TR-fettah-medium', path: 'tr/tr_TR/fettah/medium', name: 'Fettah (Turkish)', lang: 'tr-TR', mb: 63, onnx: '5d14d5222f36aea2b8fc8dba097fcb18dcf8f5b33e5b2aa76b5e0b44602aa8d7', json: '0738ecd770d4102fa967a784ae89f64d846b1b5f104076e410c978fefa70b3e7' },
  { id: 'nl_NL-mls-medium', path: 'nl/nl_NL/mls/medium', name: 'MLS (Dutch)', lang: 'nl-NL', mb: 76, onnx: '88312e0fbf505b87caf2373d94c1384892e86b1bf2ee482cf65dc8ba179cc7d3', json: '6ddb215d38f1392ab935ad45441b82ada1eeae0452a2d6849ed71ea4f2e0aa63' },
];

const root = () => process.env.KEEPFRAME_PIPER_DIR ?? path.join(app.getPath('userData'), 'models', 'piper');
const binDir = () => path.join(root(), 'piper');
const voiceDir = () => path.join(root(), 'voices');
const exe = () => process.env.KEEPFRAME_PIPER_BIN ?? path.join(binDir(), process.platform === 'win32' ? 'piper.exe' : 'piper');
const build = () => BUILDS[`${process.platform}-${process.arch}`];
const voiceFile = (v: PiperVoice, ext: '.onnx' | '.onnx.json') => path.join(voiceDir(), `${v.id}${ext}`);

export interface PiperStatus {
  supported: boolean; // a build exists for this computer
  program: boolean; // downloaded
  voices: { id: string; name: string; lang: string; mb: number; ready: boolean }[];
}
export function piperStatus(): PiperStatus {
  return {
    supported: !!build()?.sha256 || !!process.env.KEEPFRAME_PIPER_BIN,
    program: fs.existsSync(exe()),
    voices: PIPER_VOICES.map((v) => ({ id: v.id, name: v.name, lang: v.lang, mb: v.mb, ready: fs.existsSync(voiceFile(v, '.onnx')) && fs.existsSync(voiceFile(v, '.onnx.json')) })),
  };
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

let cancelled = false;
export const cancelPiper = () => { cancelled = true; };

/** Download `url` to `dest` and check its SHA-256; progress 0..1 within [from, to]. */
async function fetchChecked(url: string, dest: string, hash: string, onProgress: (p: number) => void, from: number, to: number) {
  if (!hash) throw new Error('This download is not available for your computer yet.');
  const res = await net.fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}). Check your internet connection.`);
  const total = Number(res.headers.get('content-length')) || 1;
  const part = `${dest}.part`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(part);
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    if (cancelled) {
      out.destroy();
      fs.rmSync(part, { force: true });
      throw new Error('cancelled');
    }
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(value)) await new Promise((r) => out.once('drain', r));
    onProgress(from + (to - from) * Math.min(1, got / total));
  }
  await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
  if ((await sha256(part)) !== hash) {
    fs.rmSync(part, { force: true });
    throw new Error('The download is not valid (it does not match the expected file). Try again.');
  }
  fs.renameSync(part, dest);
}

/** Get Piper itself (once) and a voice. */
export async function downloadPiperVoice(id: string, onProgress: (p: number) => void): Promise<void> {
  cancelled = false;
  const v = PIPER_VOICES.find((x) => x.id === id);
  if (!v) throw new Error('Unknown voice');
  const needProgram = !fs.existsSync(exe());
  const split = needProgram ? 0.3 : 0;
  if (needProgram) {
    const b = build();
    if (!b) throw new Error('Natural voices are not available for this kind of computer yet.');
    const archive = path.join(root(), path.basename(b.url));
    await fetchChecked(b.url, archive, b.sha256, onProgress, 0, split * 0.9);
    // tar reads .tar.gz everywhere and .zip on Windows 10 and later
    const r = await run(process.platform === 'win32' ? 'tar.exe' : 'tar', [archive.endsWith('.zip') ? '-xf' : '-xzf', archive, '-C', root()]);
    fs.rmSync(archive, { force: true });
    if (r.code !== 0 || !fs.existsSync(exe())) throw new Error('Could not unpack the voice program.');
    if (process.platform !== 'win32') fs.chmodSync(exe(), 0o755);
  }
  if (!fs.existsSync(voiceFile(v, '.onnx.json'))) await fetchChecked(`${VOICES}/${v.path}/${v.id}.onnx.json`, voiceFile(v, '.onnx.json'), v.json, onProgress, split, split + 0.01);
  if (!fs.existsSync(voiceFile(v, '.onnx'))) await fetchChecked(`${VOICES}/${v.path}/${v.id}.onnx`, voiceFile(v, '.onnx'), v.onnx, onProgress, split + 0.01, 1);
  onProgress(1);
}

export function removePiperVoice(id: string) {
  const v = PIPER_VOICES.find((x) => x.id === id);
  if (!v) return;
  fs.rmSync(voiceFile(v, '.onnx'), { force: true });
  fs.rmSync(voiceFile(v, '.onnx.json'), { force: true });
}

/** Read `text` with a downloaded voice into a 48 kHz mono WAV at `out`. `rate` 1 = normal speed. */
export async function piperSpeak(id: string, text: string, rate: number, out: string): Promise<void> {
  const v = PIPER_VOICES.find((x) => x.id === id) ?? (process.env.KEEPFRAME_PIPER_BIN ? ({ id } as PiperVoice) : undefined);
  if (!v) throw new Error('Unknown voice');
  const model = voiceFile(v, '.onnx');
  if (!fs.existsSync(model) || !fs.existsSync(exe())) throw new Error('Download this voice first.');
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 5000);
  if (!clean) throw new Error('There is no text to read');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const raw = `${out}.piper.wav`;
  const dir = path.dirname(exe());
  const args = ['--model', model, '--output_file', raw, '--length_scale', (1 / Math.min(3, Math.max(0.3, rate))).toFixed(3)];
  const espeak = path.join(dir, 'espeak-ng-data');
  if (fs.existsSync(espeak)) args.push('--espeak_data', espeak);
  const r = await new Promise<{ code: number; err: string }>((resolve) => {
    // the program's own libraries sit next to it
    const env = { ...process.env, LD_LIBRARY_PATH: [dir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'), DYLD_LIBRARY_PATH: [dir, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(':') };
    const p = spawn(exe(), args, { windowsHide: true, env, cwd: dir });
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', (e) => resolve({ code: -1, err: e.message }));
    p.on('close', (code) => resolve({ code: code ?? -1, err }));
    p.stdin.end(clean);
  });
  if (r.code !== 0 || !fs.existsSync(raw)) throw new Error(`The voice couldn't read this: ${r.err.trim().split('\n').pop()?.slice(0, 200) ?? 'unknown error'}`);
  const c = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
  fs.rmSync(raw, { force: true });
  if (c.code !== 0) throw new Error('Could not convert the voice audio');
}
