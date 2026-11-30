// Canonical project schema. Persisted as JSON, versioned.

export const PROJECT_VERSION = 1;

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
  codec: string;
  sizeBytes: number;
  proxyPath?: string;
  filmstripPath?: string; // sprite: one tile per second
  filmstripTiles?: number;
  waveformPath?: string; // JSON array of peaks 0..1 at WAVEFORM_RATE per second
  status: AssetStatus;
}

export const WAVEFORM_RATE = 100;
export const FILMSTRIP_TILE_W = 160;

export type TrackKind = 'main' | 'video' | 'audio' | 'text';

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
}

export type ClipKind = 'media' | 'text';

export interface Clip {
  id: string;
  kind: ClipKind;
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
}

export interface Track {
  id: string;
  kind: TrackKind;
  locked: boolean;
  muted: boolean;
  hidden: boolean;
  clips: Clip[];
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
  tracks: Track[]; // index 0 is drawn at the bottom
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
  height: 480 | 720 | 1080;
  fps: 24 | 25 | 30 | 50 | 60;
  quality: 'low' | 'recommended' | 'high';
}

export interface TextLayer {
  clipId: string;
  png: string; // base64 PNG at canvas size
}

export interface ExportProgress {
  jobId: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  progress: number; // 0..1
  outPath?: string;
  error?: string;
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
  pickMedia(): Promise<string[]>;
  importMedia(projectId: string, paths: string[]): Promise<MediaAsset[]>;
  relinkMedia(projectId: string, asset: MediaAsset, path: string): Promise<MediaAsset>;
  checkMedia(p: Project): Promise<string[]>;
  pickRelink(): Promise<string | null>;
  pickExport(defaultName: string): Promise<string | null>;
  startExport(args: { project: Project; outPath: string; settings: ExportSettings; textLayers: TextLayer[] }): Promise<string>;
  cancelExport(jobId: string): Promise<void>;
  reveal(path: string): Promise<void>;
  pathForFile(file: File): string;
  onMediaUpdated(cb: (projectId: string, a: MediaAsset) => void): () => void;
  onExportProgress(cb: (p: ExportProgress) => void): () => void;
}
