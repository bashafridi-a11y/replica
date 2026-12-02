// WebGL2 compositor. The single renderer for both the preview and every exported frame.
import { gamutMatrix, INPUT_CODE, inputGain } from '../../../shared/hdr';
import { curvesActive, curvesTexture, wheelsActive, wheelUniforms, type Curves } from '../../../shared/grade';
import type { FrameDesc, LayerDesc } from '../../../shared/frame';
import { MAX_ERASE } from '../../../shared/erase';
import { MAX_WARPS, retouchUniforms, trackAt, type LandmarkTrack } from '../../../shared/retouch';
import { sourceKey } from '../../../shared/frame';
import { FILTERS, parseCube } from '../../../shared/looks';
import type { BlendMode, Project, TransitionType, EffectType } from '../../../shared/types';
import { mediaUrl } from '../api';
import { glyphsReady, rasterText } from '../text';
import { BLEND_FS, COPY_FS, EFFECT_FS, FULL_VS, LAYER_FS, LAYER_VS, TRANS_FS } from './shaders';

export interface RawFrame {
  w: number;
  h: number;
  data: Uint8Array;
}
export type MediaSource = TexImageSource | RawFrame;
const isRaw = (s: MediaSource): s is RawFrame => (s as RawFrame).data instanceof Uint8Array && typeof (s as RawFrame).w === 'number';
export interface Sources {
  media(l: LayerDesc): MediaSource | null;
  matte?(l: LayerDesc): MediaSource | null;
  track?(file: string): LandmarkTrack | null; // landmark tracks for face retouch and body shape
}
export const matteKey = (l: LayerDesc) => `matte|${l.clipId}|${l.matte?.file}`;

const BLEND_IDX: Record<BlendMode, number> = { normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, add: 6, difference: 7, softLight: 8 };
const TRANS_IDX: Record<TransitionType, number> = {
  dissolve: 0, fadeBlack: 1, fadeWhite: 2, wipeLeft: 3, wipeRight: 4, wipeUp: 5, wipeDown: 6,
  slideLeft: 7, slideRight: 8, pushLeft: 9, pushRight: 10, zoomIn: 11, circle: 12, blur: 13,
};
const EFFECT_IDX: Record<EffectType, number> = {
  blur: 0, vignette: 1, blackWhite: 2, sepia: 3, rgbSplit: 4, glitch: 5, shake: 6, zoomPulse: 7,
  flash: 8, grain: 9, vhs: 10, mirror: 11, pixelate: 12, invert: 13,
};
const MASK_IDX = { linear: 1, mirror: 2, circle: 3, rect: 4 } as const;

interface Prog {
  p: WebGLProgram;
  u: Map<string, WebGLUniformLocation | null>;
}
interface Tex {
  tex: WebGLTexture;
  w: number;
  h: number;
}
interface Fbo extends Tex {
  fb: WebGLFramebuffer;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0, 0];
}

export class Compositor {
  readonly gl: WebGL2RenderingContext;
  private progs: Record<'layer' | 'blend' | 'trans' | 'effect' | 'copy', Prog>;
  private quad: WebGLBuffer;
  private acc: Fbo[] = [];
  private lay: Fbo[] = [];
  private cur = 0;
  private w = 0;
  private h = 0;
  private k = 1; // output px per canvas px
  private media = new Map<string, Tex & { used: number }>();
  private texts = new Map<string, Tex & { boxW: number; boxH: number; used: number }>();
  private luts = new Map<string, { tex: WebGLTexture; size: number } | 'loading' | 'error'>();
  private frameNo = 0;
  private textCanvas = document.createElement('canvas');
  onLutLoaded?: () => void; // also called when fonts finish loading
  pendingText = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available on this computer');
    this.gl = gl;
    this.progs = {
      layer: this.program(LAYER_VS, LAYER_FS),
      blend: this.program(FULL_VS, BLEND_FS),
      trans: this.program(FULL_VS, TRANS_FS),
      effect: this.program(FULL_VS, EFFECT_FS),
      copy: this.program(FULL_VS, COPY_FS),
    };
    this.quad = gl.createBuffer()!;
    // samplers of different types must not share a unit, even when unused: give uLut a placeholder
    this.dummyLut = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.dummyLut);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.blank = this.newTex(0, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  }
  private dummyLut: WebGLTexture;
  private curveTexs = new Map<string, WebGLTexture>();
  /** A curves texture, made once per distinct set of curves. */
  private curvesTex(c: Curves): WebGLTexture {
    const key = JSON.stringify(c);
    let tex = this.curveTexs.get(key);
    if (!tex) {
      const gl = this.gl;
      tex = gl.createTexture()!;
      // on its own unit: binding on the active one would replace the picture already bound there
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curvesTexture(c));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (this.curveTexs.size > 64) {
        for (const t of this.curveTexs.values()) gl.deleteTexture(t);
        this.curveTexs.clear();
      }
      this.curveTexs.set(key, tex);
    }
    return tex;
  }
  private blank: WebGLTexture;

  private program(vs: string, fs: string): Prog {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
    return { p, u: new Map() };
  }

  private use(name: keyof Compositor['progs']): (n: string) => WebGLUniformLocation | null {
    const pr = this.progs[name];
    this.gl.useProgram(pr.p);
    return (n) => {
      if (!pr.u.has(n)) pr.u.set(n, this.gl.getUniformLocation(pr.p, n));
      return pr.u.get(n)!;
    };
  }

  private newTex(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (w && h) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  private fbo(w: number, h: number): Fbo {
    const gl = this.gl;
    const tex = this.newTex(w, h);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fb, tex, w, h };
  }

  /** Output size in px, and the project canvas width it represents. */
  setSize(w: number, h: number, canvasW: number) {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    this.k = w / canvasW;
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    for (const f of [...this.acc, ...this.lay]) {
      gl.deleteFramebuffer(f.fb);
      gl.deleteTexture(f.tex);
    }
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.acc = [this.fbo(w, h), this.fbo(w, h)];
    this.lay = [this.fbo(w, h), this.fbo(w, h), this.fbo(w, h)];
  }

  private bindTarget(f: Fbo | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f ? f.fb : null);
    gl.viewport(0, 0, f ? f.w : this.canvas.width, f ? f.h : this.canvas.height);
  }

  private drawQuad(full: boolean) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const v = full ? [-1, -1, 1, -1, -1, 1, 1, 1] : [-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5];
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bindTex(unit: number, t: WebGLTexture, loc: WebGLUniformLocation | null, target: number = this.gl.TEXTURE_2D) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
    gl.uniform1i(loc, unit);
  }

  // ---------- sources ----------

  private uploadMedia(l: LayerDesc, src: MediaSource | null, keyOverride?: string): Tex | null {
    const gl = this.gl;
    const key = keyOverride ?? sourceKey(l);
    let t = this.media.get(key);
    if (!src) return t ?? null; // not ready: keep showing the last frame of this source
    if (!t) {
      t = { tex: this.newTex(0, 0), w: 0, h: 0, used: 0 };
      this.media.set(key, t);
    }
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (isRaw(src)) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, src.w, src.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src.data);
      t.w = src.w;
      t.h = src.h;
    } else {
      const el = src as HTMLVideoElement & HTMLImageElement;
      t.w = el.videoWidth || el.naturalWidth || (src as { width: number }).width;
      t.h = el.videoHeight || el.naturalHeight || (src as { height: number }).height;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    }
    t.used = this.frameNo;
    return t;
  }

  private textTex(l: LayerDesc, project: Project): (Tex & { boxW: number; boxH: number }) | null {
    const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === l.clipId);
    if (!clip?.text) return null;
    const style = clip.text;
    if (!glyphsReady(style, () => this.onLutLoaded?.())) {
      this.pendingText = true; // fonts for this script are still loading: don't cache a fallback raster
      return null;
    }
    const chars = (style.content || ' ').replace(/\n/g, '').length;
    const shown = l.reveal >= 1 ? chars : Math.floor(l.reveal * chars);
    // rasterise near the displayed size, bucketed so animated scale doesn't re-raster every frame
    const rk = Math.min(4, Math.max(0.25, this.k * 2 ** Math.ceil(Math.log2(Math.max(0.05, l.scale)))));
    const key = `${JSON.stringify(style)}|${shown}|${rk}|${l.activeWord ?? -1}`;
    let t = this.texts.get(key);
    if (!t) {
      const c = rasterText(style, l.reveal, rk, this.textCanvas, l.activeWord ?? -1);
      const gl = this.gl;
      const tex = this.newTex(0, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      t = { tex, w: c.width, h: c.height, boxW: c.width / rk, boxH: c.height / rk, used: 0 };
      this.texts.set(key, t);
    }
    t.used = this.frameNo;
    return t;
  }

  /** Load every LUT the project uses. Resolves when all are ready (export waits on this). */
  async prepare(project: Project): Promise<void> {
    await Promise.all([
      ...(project.luts ?? []).map((l) => this.loadLut(l.id, l.path)),
      ...project.assets.map((a) => a.variants?.plate).filter((f): f is string => !!f).map((f) => this.loadPlate(f)),
    ]);
  }

  // ---------- magic eraser ----------
  private plates = new Map<string, WebGLTexture | 'loading' | 'error'>();

  private loadPlate(file: string): Promise<void> {
    if (this.plates.has(file)) return Promise.resolve();
    this.plates.set(file, 'loading');
    return fetch(mediaUrl(file))
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b))
      .then((img) => {
        const gl = this.gl;
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        img.close();
        this.plates.set(file, tex);
        this.onLutLoaded?.();
      })
      .catch((e) => {
        console.error('[plate]', e);
        this.plates.set(file, 'error');
      });
  }

  private setErase(u: (n: string) => WebGLUniformLocation | null, l: LayerDesc) {
    const gl = this.gl;
    const areas = l.kind === 'media' ? l.erase?.areas ?? [] : [];
    gl.uniform1i(u('uEraseN'), areas.length);
    let plate: WebGLTexture | null = null;
    if (l.erase?.plate) {
      const p = this.plates.get(l.erase.plate);
      if (p === undefined) void this.loadPlate(l.erase.plate);
      else if (p !== 'loading' && p !== 'error') plate = p;
    }
    gl.uniform1i(u('uHasPlate'), plate ? 1 : 0);
    this.bindTex(4, plate ?? this.blank, u('uPlate'));
    if (!areas.length) return;
    const a = new Float32Array(MAX_ERASE * 4);
    const b = new Float32Array(MAX_ERASE * 4);
    areas.forEach((e, i) => {
      a.set([e.x, e.y, e.w / 2, e.h / 2], i * 4);
      b.set([e.method === 'plate' ? 0 : 1, e.feather, 0, 0], i * 4);
    });
    gl.uniform4fv(u('uEraseA[0]'), a);
    gl.uniform4fv(u('uEraseB[0]'), b);
  }

  private loadLut(id: string, path: string): Promise<void> {
    if (this.luts.has(id)) return Promise.resolve();
    this.luts.set(id, 'loading');
    return fetch(mediaUrl(path))
      .then((r) => r.text())
      .then((txt) => {
        const { size, data } = parseCube(txt);
        const gl = this.gl;
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_3D, tex);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        this.luts.set(id, { tex, size });
        this.onLutLoaded?.();
      })
      .catch((e) => {
        console.error('[lut]', e);
        this.luts.set(id, 'error');
      });
  }

  // ---------- drawing ----------

  /** Draw one layer into the bound framebuffer (GL blending must be set by the caller). */
  /** Face retouch and body shape: warps, skin and teeth areas from the clip's landmark tracks at this moment. */
  private setRetouch(u: (n: string) => WebGLUniformLocation | null, l: LayerDesc, sources: Sources) {
    const gl = this.gl;
    const look = l.kind === 'media' ? l.look : undefined;
    const aspect = (l.srcW || 1) / (l.srcH || 1);
    const face = look?.face && sources.track ? sources.track(look.face.file) : null;
    const pose = look?.pose && sources.track ? sources.track(look.pose.file) : null;
    const r = look
      ? retouchUniforms(aspect, face && look.face ? trackAt(face, look.face.ms) : null, pose && look.pose ? trackAt(pose, look.pose.ms) : null, look.retouch, look.figure)
      : null;
    gl.uniform1f(u('uRtAspect'), aspect);
    gl.uniform1i(u('uWarpN'), r ? r.warps.length : 0);
    if (r && r.warps.length) {
      const a = new Float32Array(MAX_WARPS * 4);
      const b = new Float32Array(MAX_WARPS * 4);
      r.warps.forEach((w, i) => {
        a.set([w.x, w.y, w.r, w.s], i * 4);
        b.set([w.dx, w.dy, w.mode, 0], i * 4);
      });
      gl.uniform4fv(u('uWarpA[0]'), a);
      gl.uniform4fv(u('uWarpB[0]'), b);
    }
    gl.uniform2f(u('uLegs'), r?.legs ? r.legs.y : 2, r?.legs ? r.legs.stretch : 0);
    const ell = (name: string, e: { x: number; y: number; rx: number; ry: number; angle: number; amount: number } | null) => {
      gl.uniform4f(u(`${name}A`), e?.x ?? 0, e?.y ?? 0, e?.rx ?? 1, e?.ry ?? 1);
      gl.uniform2f(u(`${name}B`), e?.angle ?? 0, e?.amount ?? 0);
    };
    ell('uSkin', r?.skin ?? null);
    ell('uMouth', r?.mouth ?? null);
  }

  private drawLayer(l: LayerDesc, project: Project, sources: Sources) {
    const gl = this.gl;
    let tex: Tex | null;
    let boxW: number;
    let boxH: number;
    if (l.kind === 'text') {
      const t = this.textTex(l, project);
      if (!t) return;
      tex = t;
      boxW = t.boxW * l.scale;
      boxH = t.boxH * l.scale;
    } else {
      tex = this.uploadMedia(l, sources.media(l));
      if (!tex) return;
      const sw = (l.srcW || tex.w) * l.crop.w;
      const sh = (l.srcH || tex.h) * l.crop.h;
      const fit = Math.min(project.canvas.width / sw, project.canvas.height / sh);
      boxW = sw * fit * l.scale;
      boxH = sh * fit * l.scale;
    }
    const u = this.use('layer');
    gl.uniform2f(u('uCenter'), l.cx, l.cy);
    gl.uniform2f(u('uSize'), boxW, boxH);
    gl.uniform1f(u('uRot'), (l.rotation * Math.PI) / 180);
    gl.uniform2f(u('uOut'), this.w, this.h);
    gl.uniform1f(u('uK'), this.k);
    this.bindTex(0, tex.tex, u('uTex'));
    gl.uniform4f(u('uCrop'), l.kind === 'text' ? 0 : l.crop.x, l.kind === 'text' ? 0 : l.crop.y, l.kind === 'text' ? 1 : l.crop.w, l.kind === 'text' ? 1 : l.crop.h);
    gl.uniform2f(u('uFlip'), l.flipH ? 1 : 0, l.flipV ? 1 : 0);
    gl.uniform1f(u('uOpacity'), l.opacity);
    gl.uniform2f(u('uTexel'), 1 / Math.max(1, tex.w), 1 / Math.max(1, tex.h));
    gl.uniform2f(u('uBox'), boxW, boxH);
    const c = l.color;
    gl.uniform1i(u('uHasAdjust'), c ? 1 : 0);
    if (c) {
      gl.uniform4f(u('uAdjA'), c.exposure, c.contrast, c.saturation, c.temperature);
      gl.uniform4f(u('uAdjB'), c.tint, c.highlights, c.shadows, 0);
    }
    // curves and colour wheels
    const wheels = c && wheelsActive(c.wheels) ? wheelUniforms(c.wheels!) : null;
    gl.uniform1i(u('uHasWheels'), wheels ? 1 : 0);
    if (wheels) {
      gl.uniform3f(u('uLift'), ...wheels.lift);
      gl.uniform3f(u('uGamma'), ...wheels.gamma);
      gl.uniform3f(u('uGain'), ...wheels.gain);
    }
    const cz = l.kind === 'media' ? l.censor : undefined;
    gl.uniform4f(u('uCensor'), cz?.x ?? 0, cz?.y ?? 0, cz?.w ?? 0, cz?.h ?? 0);
    gl.uniform2f(u('uCensorK'), cz ? (cz.kind === 'pixelate' ? 2 : 1) : 0, cz?.amount ?? 0);
    // HDR / camera log first (GLSL mat3 is column-major, ours row-major: transpose)
    const ik = l.kind === 'media' && l.input ? l.input : 'none';
    gl.uniform1i(u('uInput'), INPUT_CODE[ik]);
    gl.uniformMatrix3fv(u('uGamut'), true, gamutMatrix(ik));
    gl.uniform1f(u('uInGain'), inputGain(ik));
    const curves = c && curvesActive(c.curves) ? this.curvesTex(c.curves!) : null;
    gl.uniform1i(u('uHasCurves'), curves ? 1 : 0);
    this.bindTex(5, curves ?? this.blank, u('uCurves'));
    gl.uniform1f(u('uVignette'), c?.vignette ?? 0);
    gl.uniform1f(u('uSharpen'), c?.sharpen ?? 0);
    const look = l.filter && FILTERS.find((f) => f.id === l.filter!.id);
    gl.uniform1i(u('uHasFilter'), look ? 1 : 0);
    if (look) {
      const a = look.adjust;
      gl.uniform4f(u('uFiltA'), a.exposure ?? 0, a.contrast ?? 0, a.saturation ?? 0, a.temperature ?? 0);
      gl.uniform4f(u('uFiltB'), a.tint ?? 0, a.highlights ?? 0, a.shadows ?? 0, 0);
      gl.uniform4f(u('uFiltX'), look.mono ? 1 : 0, look.fade ?? 0, 0, l.filter!.intensity);
      const tone = look.tone ?? [1, 1, 1];
      gl.uniform3f(u('uFiltTone'), tone[0], tone[1], tone[2]);
    }
    const lut = l.lut && this.luts.get(l.lut.id);
    if (l.lut && !lut) {
      const def = project.luts?.find((x) => x.id === l.lut!.id);
      if (def) void this.loadLut(def.id, def.path);
    }
    const lutOk = lut && typeof lut === 'object';
    gl.uniform1i(u('uHasLut'), lutOk ? 1 : 0);
    this.bindTex(1, lutOk ? lut.tex : this.dummyLut, u('uLut'), gl.TEXTURE_3D);
    if (lutOk) {
      gl.uniform1f(u('uLutSize'), lut.size);
      gl.uniform1f(u('uLutAmt'), l.lut!.intensity);
    }
    gl.uniform1i(u('uHasChroma'), l.chroma ? 1 : 0);
    if (l.chroma) {
      const [r, g, b] = hexToRgb(l.chroma.color);
      gl.uniform3f(u('uKey'), r, g, b);
      gl.uniform3f(u('uChromaP'), l.chroma.similarity, l.chroma.smoothness, l.chroma.spill);
    }
    this.setRetouch(u, l, sources);
    this.setErase(u, l);
    const matte = l.matte && sources.matte ? this.uploadMedia(l, sources.matte(l), matteKey(l)) : null;
    gl.uniform1i(u('uHasMatte'), matte ? 1 : 0);
    this.bindTex(2, matte ? matte.tex : this.blank, u('uMatte'));
    const m = l.mask;
    gl.uniform1i(u('uMaskShape'), m ? MASK_IDX[m.shape] : 0);
    if (m) {
      gl.uniform4f(u('uMaskA'), m.x, m.y, m.w, m.h);
      gl.uniform4f(u('uMaskB'), (m.rotation * Math.PI) / 180, m.feather, m.roundness, m.invert ? 1 : 0);
    }
    this.drawQuad(false);
  }

  private full(name: 'blend' | 'trans' | 'effect' | 'copy') {
    const u = this.use(name);
    this.gl.uniform2f(u('uSize'), this.w, this.h);
    return u;
  }

  render(desc: FrameDesc, project: Project, sources: Sources, toScreen = true) {
    const gl = this.gl;
    this.frameNo++;
    this.pendingText = false;
    gl.disable(gl.DEPTH_TEST);
    this.cur = 0;
    this.bindTarget(this.acc[0]);
    const [r, g, b] = hexToRgb(desc.background);
    gl.clearColor(r, g, b, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const premulBlend = () => {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    };
    const clearTo = (f: Fbo) => {
      this.bindTarget(f);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    for (const it of desc.items) {
      if (it.type === 'layer') {
        if (it.layer.blend === 'normal') {
          this.bindTarget(this.acc[this.cur]);
          premulBlend();
          this.drawLayer(it.layer, project, sources);
        } else {
          clearTo(this.lay[0]);
          premulBlend();
          this.drawLayer(it.layer, project, sources);
          gl.disable(gl.BLEND);
          this.bindTarget(this.acc[1 - this.cur]);
          const u = this.full('blend');
          this.bindTex(0, this.acc[this.cur].tex, u('uBase'));
          this.bindTex(1, this.lay[0].tex, u('uLayer'));
          gl.uniform1i(u('uMode'), BLEND_IDX[it.layer.blend]);
          this.drawQuad(true);
          this.cur = 1 - this.cur;
        }
      } else if (it.type === 'transition') {
        clearTo(this.lay[0]);
        premulBlend();
        this.drawLayer(it.a, project, sources);
        clearTo(this.lay[1]);
        premulBlend();
        this.drawLayer(it.b, project, sources);
        gl.disable(gl.BLEND);
        clearTo(this.lay[2]);
        const u = this.full('trans');
        this.bindTex(0, this.lay[0].tex, u('uA'));
        this.bindTex(1, this.lay[1].tex, u('uB'));
        gl.uniform1i(u('uType'), TRANS_IDX[it.transition.type]);
        gl.uniform1f(u('uP'), Math.min(1, Math.max(0, it.progress)));
        this.drawQuad(true);
        this.bindTarget(this.acc[this.cur]);
        premulBlend();
        const c = this.full('copy');
        this.bindTex(0, this.lay[2].tex, c('uSrc'));
        this.drawQuad(true);
      } else {
        gl.disable(gl.BLEND);
        this.bindTarget(this.acc[1 - this.cur]);
        const u = this.full('effect');
        this.bindTex(0, this.acc[this.cur].tex, u('uSrc'));
        gl.uniform1i(u('uType'), EFFECT_IDX[it.effect.type]);
        gl.uniform1f(u('uAmt'), it.effect.intensity);
        gl.uniform1f(u('uTime'), it.localMs / 1000);
        this.drawQuad(true);
        this.cur = 1 - this.cur;
      }
    }
    gl.disable(gl.BLEND);
    if (toScreen) {
      this.bindTarget(null);
      const u = this.full('copy');
      this.bindTex(0, this.acc[this.cur].tex, u('uSrc'));
      this.drawQuad(true);
    }
    this.gc();
  }

  /** RGBA of the last rendered frame, bottom row first (ffmpeg flips it). */
  readPixels(out?: Uint8Array): Uint8Array {
    const gl = this.gl;
    const buf = out ?? new Uint8Array(this.w * this.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc[this.cur].fb);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf;
  }

  /** RGBA at (fx, fy) in 0..1 of the last frame, top-left origin. Used by tests and the colour picker. */
  /** The last frame, top row first, scaled down to at most `maxW` pixels wide (for scopes). */
  snapshot(maxW = 240): { data: Uint8Array; w: number; h: number } | null {
    if (!this.w || !this.h) return null;
    const gl = this.gl;
    const full = new Uint8Array(this.w * this.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc[this.cur].fb);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, full);
    const k = Math.max(1, Math.ceil(this.w / maxW));
    const w = Math.floor(this.w / k);
    const h = Math.floor(this.h / k);
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const sy = this.h - 1 - y * k; // WebGL rows are bottom-up
      for (let x = 0; x < w; x++) data.set(full.subarray((sy * this.w + x * k) * 4, (sy * this.w + x * k) * 4 + 4), (y * w + x) * 4);
    }
    return { data, w, h };
  }

  pixelAt(fx: number, fy: number): [number, number, number, number] {
    const gl = this.gl;
    const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc[this.cur].fb);
    gl.readPixels(Math.min(this.w - 1, Math.floor(fx * this.w)), Math.min(this.h - 1, Math.floor((1 - fy) * this.h)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2], px[3]];
  }

  /** Free textures of sources not used for a while. */
  private gc() {
    if (this.frameNo % 120 !== 0) return;
    for (const map of [this.media, this.texts] as Map<string, Tex & { used: number }>[])
      for (const [k, t] of map)
        if (this.frameNo - t.used > 240) {
          this.gl.deleteTexture(t.tex);
          map.delete(k);
        }
  }

  dispose() {
    const ext = this.gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
  }
}
