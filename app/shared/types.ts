import type { EraseArea } from './erase';
import type { Figure, Retouch } from './retouch';
// Canonical project schema. Persisted as JSON, versioned.

export const PROJECT_VERSION = 2;

export type AssetKind = 'video' | 'image' | 'audio';
export type AssetStatus = 'ok' | 'offline' | 'processing';

export interface MediaAsset {
  id: string;
  kind: AssetKind;
  path: string;
  name: string;
  durationMs: number; // 0 for images (any length)
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  hasVideo: boolean;
  channels?: number;
  colorSpace?: string; // ffprobe color_space of the video stream ('unknown' when untagged)
  hdr?: 'pq' | 'hlg'; // HDR video (from the file's transfer tag)
  audioStream?: number; // which audio track to use (a:N), when not the first: the first one ffmpeg can decode
  audioTracks?: number; // how many audio tracks the file has, when more than one
  pixFmt?: string; // video pixel format (the browser can't play every H.264 kind)
  generated?: 'sticker' | 'voice' | 'freeze'; // made by the app, not the user's own media
  synthetic?: boolean; // speech made by text to speech (not a recording of a person)
  codec: string;
  sizeBytes: number;
  proxyPath?: string;
  filmstripPath?: string; // sprite: one tile per second
  filmstripTiles?: number;
  waveformPath?: string; // JSON array of peaks 0..255 at WAVEFORM_RATE per second
  status: AssetStatus;
  /** Derived files made by ffmpeg jobs. Preview and export both read them, so they always agree. */
  variants?: Partial<Record<VariantKind, string>>;
  pendingVariants?: VariantKind[];
  beats?: number[]; // source ms of detected beats
  scenes?: number[]; // source ms of detected shot changes
  // library
  bin?: string; // id of the bin it's in (none: top level)
  keywords?: string[];
  rating?: number; // 1..5 stars (none: unrated)
  speech?: SpeechLine[]; // what's said, for search (source ms)
}

/** An object tracked through a media clip: its centre over source time (0..1 of the frame) and its size. */
export interface Tracking {
  points: { ms: number; x: number; y: number }[];
  box: { w: number; h: number }; // fractions of the frame
}

export interface Bin {
  id: string;
  name: string;
}
export interface SpeechLine {
  start: number;
  end: number;
  text: string;
}

export type VariantKind = 'reversed' | 'stabilized' | 'denoised' | 'smooth' | 'matte' | 'face' | 'pose' | 'plate'; // face/pose: landmark tracks (JSON); plate: empty-scene image for the eraser

export const WAVEFORM_RATE = 100;
export const FILMSTRIP_TILE_W = 160;

export type TrackKind = 'main' | 'video' | 'audio' | 'text' | 'effect';

export interface Transform {
  x: number; // centre offset from canvas centre, in canvas px
  y: number;
  scale: number; // 1 = fit to canvas
  rotation: number; // degrees, clockwise
  flipH: boolean;
  flipV: boolean;
}

export interface Crop {
  l: number; // fractions 0..1 of the source
  t: number;
  r: number;
  b: number;
}

export interface TextStyle {
  content: string;
  fontFamily: string;
  fontSize: number; // canvas px
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  background: string | null;
  highlight?: string | null; // captions: colour of the word being spoken
  uppercase?: boolean; // draw in capitals (the stored text keeps its case)
  highlightBox?: boolean; // captions: a box in the highlight colour behind the spoken word, instead of recolouring it
  pop?: boolean; // captions: the spoken word is drawn slightly larger
  maxWidth?: number; // canvas px: shrink the text to fit this width (short-form captions stay inside the safe area)
}

export type ClipKind = 'media' | 'text' | 'effect' | 'compound';

export interface Clip {
  id: string;
  kind: ClipKind;
  /** compound clip: plays a stretch (inMs, durationMs) of another timeline of the project */
  compound?: { timelineId: string };
  multicam?: { angle: number; audio: number }; // a compound clip of synced camera angles: the one shown, the one heard
  assetId?: string;
  startMs: number; // position on the timeline
  durationMs: number;
  inMs: number; // offset into the source
  volume: number; // 0..2
  fadeInMs: number;
  fadeOutMs: number;
  linkId?: string; // clips sharing a linkId move together
  audioOnly?: boolean; // a video asset used for its sound only (extracted audio)
  transform: Transform;
  crop: Crop;
  opacity: number; // 0..1
  text?: TextStyle;

  // phase 2 (all optional)
  keyframes?: Partial<Record<KeyProp, Keyframe[]>>;
  speed?: Speed;
  reversed?: boolean;
  stabilize?: boolean;
  /** slow motion with made-up in-between frames (a copy with 4× the frames), instead of repeated frames */
  smoothSlow?: boolean;
  tracking?: Tracking; // a followed patch of the picture (object tracking)
  censor?: { kind: 'blur' | 'pixelate'; amount?: number; grow?: number }; // hide the tracked patch
  colorInput?: import('./hdr').InputSetting; // HDR / camera log conversion (default: automatic, from the file)
  denoise?: boolean;
  transition?: Transition; // between this clip and the next one on the main track
  anim?: { in?: Anim; out?: Anim; combo?: Anim };
  color?: ColorAdjust;
  filter?: { id: string; intensity: number }; // a look from FILTERS
  lut?: { id: string; intensity: number }; // project.luts
  blend?: BlendMode;
  mask?: Mask;
  chroma?: Chroma;
  effect?: Effect; // effect clips on effect tracks

  // phase 3
  caption?: { words: CaptionWord[] }; // a caption line: word timings relative to the clip start
  removeBg?: boolean; // uses the 'matte' variant as alpha
  retouch?: Retouch; // face retouch, uses the 'face' landmark track
  figure?: Figure; // body shape, uses the 'pose' landmark track
  erase?: EraseArea[]; // magic eraser areas
  eraseBaked?: { key: string; file: string }; // AI eraser: processed copy of the source, valid while its areas match `key`
}

export interface CaptionWord {
  t0: number;
  t1: number;
  text: string;
}

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';
export type KeyProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume';
export interface Keyframe {
  t: number; // ms from the clip's start on the timeline
  v: number;
  ease: Easing; // easing of the segment that starts at this keyframe
}

export interface Speed {
  rate: number; // 0.1..100
  curve?: { name: string; points: { x: number; y: number }[] }; // y multiplies rate over normalised clip time
  keepPitch: boolean;
}

export type TransitionType =
  | 'dissolve' | 'fadeBlack' | 'fadeWhite' | 'wipeLeft' | 'wipeRight' | 'wipeUp' | 'wipeDown'
  | 'slideLeft' | 'slideRight' | 'pushLeft' | 'pushRight' | 'zoomIn' | 'circle' | 'blur';
export interface Transition {
  type: TransitionType;
  durationMs: number;
}

export type AnimType =
  | 'fade' | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown' | 'zoomIn' | 'zoomOut' | 'spin' | 'pop' | 'typewriter'
  | 'pulse' | 'swing' | 'float';
export interface Anim {
  type: AnimType;
  durationMs: number;
}

export interface ColorAdjust {
  exposure: number; // -1..1 stops/2
  contrast: number; // -1..1
  saturation: number; // -1..1
  temperature: number; // -1..1
  tint: number; // -1..1
  highlights: number; // -1..1
  shadows: number; // -1..1
  vignette: number; // 0..1
  sharpen: number; // 0..1
  curves?: import('./grade').Curves;
  wheels?: import('./grade').Wheels;
}

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'add' | 'difference' | 'softLight';

export interface Mask {
  shape: 'linear' | 'mirror' | 'circle' | 'rect';
  x: number; // centre, in fractions of the clip box (-0.5..0.5)
  y: number;
  w: number; // size in fractions of the clip box
  h: number;
  rotation: number; // degrees
  feather: number; // 0..1
  roundness: number; // rect corners 0..1
  invert: boolean;
}

export interface Chroma {
  color: string; // #rrggbb
  similarity: number; // 0..1
  smoothness: number; // 0..1
  spill: number; // 0..1
}

export type EffectType =
  | 'blur' | 'vignette' | 'blackWhite' | 'sepia' | 'rgbSplit' | 'glitch' | 'shake' | 'zoomPulse'
  | 'flash' | 'grain' | 'vhs' | 'mirror' | 'pixelate' | 'invert';
export interface Effect {
  type: EffectType;
  intensity: number; // 0..1
}

export interface Lut {
  id: string;
  name: string;
  path: string; // copied into the project cache
}

export interface Track {
  id: string;
  kind: TrackKind;
  locked: boolean;
  muted: boolean;
  hidden: boolean;
  clips: Clip[];
  captions?: boolean; // a text track holding generated/imported captions
  captionWords?: number; // captions: words per line the track was built with (unset = by length)
  captionLang?: string; // captions: language of the text (ISO 639-1), when known
}

export interface Canvas {
  width: number;
  height: number;
  fps: number;
  background: string;
}

export interface Project {
  version: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  canvas: Canvas;
  assets: MediaAsset[];
  bins?: Bin[];
  tracks: Track[]; // index 0 is drawn at the bottom
  luts?: Lut[];
  markers?: Marker[];
  /** the open timeline's id and name; the project's other timelines are in `timelines` */
  timelineId?: string;
  timelineName?: string;
  timelines?: Timeline[];
  timelineOrder?: string[]; // ids of the other timelines, in the order they were made
  /** Non-speech sounds the recogniser heard (laughter), in timeline ms; moved by cuts like captions are. */
  soundEvents?: SoundEvent[];
}

/** A timeline that isn't open: its own tracks and markers (sequences, alternative cuts, compound clips' insides). */
export interface Timeline {
  id: string;
  name: string;
  tracks: Track[];
  markers?: Marker[];
  soundEvents?: SoundEvent[];
  angles?: string[]; // multicam: the angle tracks' ids, in angle order
}

/** A point on the timeline: clips snap to it; named ones become chapters when exporting. */
export interface Marker {
  t: number; // timeline ms
  name?: string;
  color?: string;
}

export interface SoundEvent {
  start: number;
  end: number;
  kind: 'laugh';
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  durationMs: number;
  width: number;
  height: number;
  coverPath?: string;
}

export interface ExportSettings {
  chapterIntro?: string; // the name of the opening chapter, in the interface language
  height: 480 | 720 | 1080 | 1440 | 2160;
  fps: 24 | 25 | 30 | 50 | 60;
  quality: 'low' | 'recommended' | 'high';
  codec: 'h264' | 'hevc' | 'prores' | 'dnxhr'; // prores/dnxhr: master files (.mov)
  hardware: boolean; // use a hardware encoder when one works, else fall back to software
  format?: 'mp4' | 'gif' | 'audio' | 'mov'; // default mp4; mov: a master file for other editors
  loudness?: 'off' | 'social' | 'podcast'; // EBU R128 normalisation: -14 / -16 LUFS
}

export interface Settings {
  previewQuality?: 'full' | 'half' | 'quarter';
  hardwareEncoding: boolean;
  proxies: 'auto' | 'off';
  defaultFps: number;
  /** interface language code, or 'auto' to follow the computer */
  language?: string;
  /** keyboard layout: 'keepframe' | 'premiere' | 'finalcut' */
  keymap?: 'keepframe' | 'premiere' | 'finalcut';
}

export interface EncoderInfo {
  h264: string[]; // working encoder names, best first; software last
  hevc: string[];
}

/** One decoded layer handed from main to the renderer during export. */
export interface FrameLayer {
  w: number;
  h: number;
  data: Uint8Array; // RGBA, top row first
}



export const ASPECTS: { label: string; w: number; h: number }[] = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '1:1', w: 1080, h: 1080 },
  { label: '4:5', w: 1080, h: 1350 },
  { label: '21:9', w: 2560, h: 1080 },
];

export interface Api {
  listProjects(): Promise<ProjectSummary[]>;
  createProject(opts: { name: string; width: number; height: number; fps: number }): Promise<Project>;
  loadProject(id: string): Promise<Project>;
  saveProject(p: Project): Promise<void>;
  deleteProject(id: string): Promise<void>;
  renameProject(id: string, name: string): Promise<void>;
  listVersions(id: string): Promise<{ file: string; savedAt: string }[]>;
  packageProject(id: string): Promise<string | null>;
  openPackage(): Promise<string | null>;
  restoreVersion(id: string, file: string): Promise<Project>;
  pickMedia(): Promise<string[]>;
  importMedia(projectId: string, paths: string[]): Promise<MediaAsset[]>;
  relinkMedia(projectId: string, asset: MediaAsset, path: string): Promise<MediaAsset>;
  checkMedia(p: Project): Promise<string[]>;
  pickRelink(): Promise<string | null>;
  requestVariant(projectId: string, asset: MediaAsset, kind: VariantKind): Promise<void>;
  freezeFrame(projectId: string, asset: MediaAsset, sourceMs: number, reversed: boolean): Promise<MediaAsset>;
  pickLut(projectId: string): Promise<Lut | null>;
  pickExport(defaultName: string, ext?: string): Promise<string | null>;
  exportBegin(args: { project: Project; outPath: string; settings: ExportSettings }): Promise<{ jobId: string; frames: number; width: number; height: number; encoder: string }>;
  exportFrame(jobId: string, n: number): Promise<Record<string, FrameLayer>>;
  exportWrite(jobId: string, rgba: Uint8Array): Promise<void>;
  exportFinish(jobId: string): Promise<string>;
  exportCancel(jobId: string): Promise<void>;
  encoders(): Promise<EncoderInfo>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<void>;
  cacheInfo(): Promise<{ bytes: number; dir: string }>;
  clearCache(): Promise<void>;
  captionEngines(): Promise<CaptionEngineInfo[]>;
  downloadModel(id: string): Promise<void>;
  transcribe(args: { project: Project; engine: string; language: string; includeMusic: boolean; translate?: boolean }): Promise<Transcript>;
  cancelTranscribe(): Promise<void>;
  pickSrt(): Promise<string | null>;
  saveText(defaultName: string, ext: string, text: string): Promise<string | null>;
  ttsVoices(): Promise<{ id: string; name: string; lang: string }[]>;
  ttsSpeak(args: { projectId: string; text: string; voice: string; rate: number }): Promise<MediaAsset>;
  /** natural offline voices (Piper): what's offered and downloaded */
  piperStatus(): Promise<{ supported: boolean; program: boolean; voices: { id: string; name: string; lang: string; mb: number; ready: boolean }[] }>;
  piperDownload(id: string): Promise<void>;
  /** the third-party licences and credits file shipped with the app (markdown) */
  licences(): Promise<string>;
  /** opens THIRD_PARTY_NOTICES.md (every package's licence text) in the system's viewer */
  openNotices(): Promise<string>;
  /** features switched off until their licences are cleared */
  policy(): Promise<{ aiEraser: boolean }>;
  /** an exported file's length, shape and size (share helper) */
  exportInfo(file: string): Promise<{ durationMs: number; width: number; height: number; sizeBytes: number }>;
  copyText(text: string): Promise<void>;
  /** posting to YouTube with the official API (the person's own channel) */
  youtubeStatus(): Promise<{ configured: boolean; connected: boolean }>;
  youtubeConnect(): Promise<void>;
  youtubeDisconnect(): Promise<void>;
  youtubeCancel(): Promise<void>;
  youtubeUpload(u: { file: string; title: string; description: string; tags: string[]; privacy: 'private' | 'unlisted' | 'public'; madeForKids: boolean; synthetic: boolean }): Promise<string>;
  piperCancel(): Promise<void>;
  piperRemove(id: string): Promise<void>;
  segmenterModel(): Promise<Uint8Array>;
  visionModel(name: 'face' | 'pose'): Promise<Uint8Array>;
  trackBegin(asset: MediaAsset): Promise<{ jobId: string; frames: number; width: number; height: number; fps: number }>;
  trackFrame(jobId: string, n: number): Promise<FrameLayer | null>;
  trackSave(jobId: string, projectId: string, assetId: string, kind: 'face' | 'pose', json: string): Promise<MediaAsset>;
  trackCancel(jobId: string): Promise<void>;
  makePlate(projectId: string, asset: MediaAsset): Promise<MediaAsset>;
  inpaintStatus(): Promise<{ ready: boolean; mb: number; stub: boolean; file?: string }>;
  inpaintDownload(): Promise<void>;
  inpaintBegin(projectId: string, asset: MediaAsset, key: string): Promise<{ jobId: string; frames: number; width: number; height: number; fps: number }>;
  inpaintFrame(jobId: string, n: number): Promise<FrameLayer | null>;
  inpaintWrite(jobId: string, rgba: Uint8Array): Promise<void>;
  inpaintFinish(jobId: string): Promise<string>;
  inpaintCancel(jobId: string): Promise<void>;
  inpaintNative(): Promise<boolean>;
  inpaintRunNative(projectId: string, asset: MediaAsset, areas: EraseArea[]): Promise<{ key: string; file: string }>;
  inpaintCancelNative(): Promise<void>;
  translateStatus(): Promise<{ code: string; ready: boolean }[]>;
  translateDownload(code: string): Promise<void>;
  translateNative(code: string, texts: string[]): Promise<string[]>;
  translateCancel(): Promise<void>;
  translateModelFiles(code: string): Promise<{ dir: string; files: string[] }>;
  detectScenes(asset: MediaAsset): Promise<number[]>;
  /** follow a patch of a video (centre and size: fractions of the frame) from one source time to another */
  trackObject(asset: MediaAsset, fromMs: number, toMs: number, start: { x: number; y: number }, box: { w: number; h: number }): Promise<{ ms: number; x: number; y: number; score: number }[]>;
  saveRecording(projectId: string, bytes: Uint8Array, name: string): Promise<MediaAsset>;
  matteBegin(projectId: string, asset: MediaAsset): Promise<{ jobId: string; frames: number; width: number; height: number; fps: number }>;
  matteFrame(jobId: string, n: number): Promise<FrameLayer | null>;
  matteWrite(jobId: string, gray: Uint8Array): Promise<void>;
  matteFinish(jobId: string, projectId: string, assetId: string): Promise<MediaAsset>;
  matteCancel(jobId: string, projectId: string, assetId: string): Promise<void>;
  sampleFrames(asset: MediaAsset, times: number[], width: number): Promise<FrameLayer[]>;
  listTemplates(): Promise<TemplateInfo[]>;
  saveTemplate(project: Project, name: string): Promise<void>;
  deleteTemplate(id: string): Promise<void>;
  saveImage(projectId: string, name: string, png: Uint8Array): Promise<MediaAsset>;
  onProgress(cb: (channel: string, p: number, info?: string) => void): () => void;
  reveal(path: string): Promise<void>;
  pathForFile(file: File): string;
  onMediaUpdated(cb: (projectId: string, a: MediaAsset) => void): () => void;
}

export interface CaptionEngineInfo {
  id: string; // 'whisper-tiny', 'whisper-base', 'whisper-small', 'basic'
  name: string;
  detail: string;
  languages: 'many' | 'en';
  ready: boolean; // binary and model present
  needs?: string; // what is missing, in plain words
  downloadMB?: number; // model download size when not ready
}

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  width: number;
  height: number;
  slots: { kind: 'video' | 'image'; durationMs: number; label: string; region?: { x: number; y: number; w: number; h: number } }[];
  project: Project; // media clips reference assets with ids "slot:0", "slot:1", …
}

export interface Transcript {
  lines: CaptionLine[];
  events: SoundEvent[];
  /** language of the captions (ISO 639-1): what Whisper heard, or 'en' when it translated */
  language?: string;
}

export interface CaptionLine {
  start: number; // timeline ms
  end: number;
  text: string;
  words: { start: number; end: number; text: string }[];
}
