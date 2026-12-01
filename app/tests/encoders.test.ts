// Working files (proxies, reversed/stabilised clips, mattes) must encode with whatever H.264 encoder the
// installed ffmpeg has. Installers ship LGPL ffmpeg: OpenH264, never x264.
import { describe, expect, it } from 'vitest';
import { workingFileArgs } from '../electron/encoders';

describe('working-file encoder arguments', () => {
  it('x264 uses a quality target, best for mattes', () => {
    expect(workingFileArgs('libx264', 'matte', 384, 216, 30)).toEqual(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '15', '-pix_fmt', 'yuv420p']);
    expect(workingFileArgs('libx264', 'proxy', 1280, 720, 30)).toContain('23');
  });
  it('OpenH264 (what installers ship) gets a bitrate sized to the picture and never x264 options', () => {
    const a = workingFileArgs('libopenh264', 'variant', 1920, 1080, 30);
    expect(a.slice(0, 2)).toEqual(['-c:v', 'libopenh264']);
    expect(a).not.toContain('-crf');
    expect(a).not.toContain('-preset');
    expect(a).toContain('yuv420p');
    expect(Number(a[a.indexOf('-b:v') + 1].replace('M', ''))).toBeCloseTo(15.6, 0); // 1080p30 at 0.25 bits a pixel
    expect(workingFileArgs('libopenh264', 'matte', 384, 216, 30)[3]).toBe('1.5M'); // floor for tiny pictures
  });
  it('hardware encoders get a bitrate too', () => {
    const a = workingFileArgs('h264_videotoolbox', 'proxy', 1280, 720, 30);
    expect(a.slice(0, 4)).toEqual(['-c:v', 'h264_videotoolbox', '-b:v', '3.3M']);
    expect(a).not.toContain('-allow_skip_frames');
  });
});
