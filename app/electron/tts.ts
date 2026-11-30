// Text to speech with the computer's own voices: macOS `say`, Windows SAPI (System.Speech), Linux espeak-ng.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { FFMPEG, run } from './ffmpeg';

export interface Voice {
  id: string;
  name: string;
  lang: string;
}

function exec(bin: string, args: string[], env?: NodeJS.ProcessEnv): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { windowsHide: true, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', (e) => resolve({ code: -1, out, err: e.message }));
    p.on('close', (code) => resolve({ code: code ?? -1, out, err }));
  });
}

const PS = (script: string) => ['-NoProfile', '-NonInteractive', '-Command', script];

export async function voices(): Promise<Voice[]> {
  if (process.platform === 'darwin') {
    const r = await exec('say', ['-v', '?']);
    return r.out
      .split('\n')
      .map((l) => /^(.+?)\s{2,}([a-z]{2}[_-][A-Z]{2})\s/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ id: m[1].trim(), name: m[1].trim(), lang: m[2].replace('_', '-') }));
  }
  if (process.platform === 'win32') {
    const r = await exec('powershell.exe', PS('Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }'));
    return r.out.split(/\r?\n/).filter((l) => l.includes('|')).map((l) => {
      const [name, lang] = l.split('|');
      return { id: name.trim(), name: name.trim(), lang: lang.trim() };
    });
  }
  const r = await exec('espeak-ng', ['--voices']);
  if (r.code !== 0) return [];
  return r.out
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 4)
    .map((c) => ({ id: c[1], name: `${c[3].replace(/_/g, ' ')} (${c[1]})`, lang: c[1] }));
}

/** Speak `text` into a 48 kHz WAV at `out`. `rate` is a multiplier (1 = normal). */
export async function speak(text: string, voice: string, rate: number, out: string): Promise<void> {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 5000);
  if (!clean) throw new Error('There is no text to read');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const raw = `${out}.raw${process.platform === 'darwin' ? '.aiff' : '.wav'}`;
  let r: { code: number; err: string };
  if (process.platform === 'darwin') {
    r = await exec('say', [...(voice ? ['-v', voice] : []), '-r', String(Math.round(175 * rate)), '-o', raw, '--', clean]);
  } else if (process.platform === 'win32') {
    // text and options go through the environment, never into the script itself
    r = await exec('powershell.exe', PS('Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; if ($env:RW_VOICE) { $s.SelectVoice($env:RW_VOICE) }; $s.Rate = [int]$env:RW_RATE; $s.SetOutputToWaveFile($env:RW_OUT); $s.Speak($env:RW_TEXT); $s.Dispose()'), {
      RW_TEXT: clean, RW_VOICE: voice, RW_RATE: String(Math.max(-10, Math.min(10, Math.round((rate - 1) * 10)))), RW_OUT: raw,
    });
  } else {
    r = await exec('espeak-ng', [...(voice ? ['-v', voice] : []), '-s', String(Math.round(175 * rate)), '-w', raw, '--', clean]);
  }
  if (r.code !== 0 || !fs.existsSync(raw)) throw new Error(process.platform === 'linux' && /ENOENT|not found/i.test(r.err) ? 'Text to speech needs espeak-ng on Linux (sudo apt install espeak-ng).' : `Text to speech failed: ${r.err.trim().slice(0, 200)}`);
  const c = await run(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
  fs.rmSync(raw, { force: true });
  if (c.code !== 0) throw new Error('Could not convert the voice audio');
}
