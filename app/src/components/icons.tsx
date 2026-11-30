// Simple original line icons (24px grid, currentColor).
import type { ReactNode } from 'react';

const I = (children: ReactNode) => () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

export const IconPlay = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15l13-7.5z" /></svg>
);
export const IconPause = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="5" y="4" width="5" height="16" rx="1" /><rect x="14" y="4" width="5" height="16" rx="1" /></svg>
);
export const IconUndo = I(<><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>);
export const IconRedo = I(<><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></>);
export const IconSplit = I(<><path d="M12 3v18" /><path d="m7 8-3 4 3 4" /><path d="m17 8 3 4-3 4" /></>);
export const IconTrash = I(<><path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 13h10l1-13" /><path d="M9 7V4h6v3" /></>);
export const IconCopy = I(<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></>);
export const IconMagnet = I(<><path d="M6 3v8a6 6 0 0 0 12 0V3" /><path d="M6 7h4M14 7h4" /></>);
export const IconLink = I(<><path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1" /><path d="M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1" /></>);
export const IconUnlink = I(<><path d="M15 9l3-3a3 3 0 0 0-4.2-4.2L11 4.6" /><path d="M9 15l-3 3a3 3 0 0 0 4.2 4.2L13 19.4" /><path d="M4 4l16 16" /></>);
export const IconAudio = I(<><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>);
export const IconMedia = I(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m10 9 5 3-5 3z" /></>);
export const IconText = I(<><path d="M5 6V4h14v2" /><path d="M12 4v16" /><path d="M9 20h6" /></>);
export const IconLock = I(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>);
export const IconUnlock = I(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.5-2" /></>);
export const IconEye = I(<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>);
export const IconEyeOff = I(<><path d="M3 3l18 18" /><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1" /></>);
export const IconVolume = I(<><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M16 9a4 4 0 0 1 0 6" /><path d="M19 6a8 8 0 0 1 0 12" /></>);
export const IconMute = I(<><path d="M11 5 6 9H3v6h3l5 4z" /><path d="m17 9 5 6M22 9l-5 6" /></>);
export const IconPlus = I(<><path d="M12 5v14M5 12h14" /></>);
export const IconExport = I(<><path d="M12 3v12" /><path d="m7 8 5-5 5 5" /><path d="M5 21h14" /></>);
export const IconBack = I(<><path d="m15 18-6-6 6-6" /></>);
export const IconFit = I(<><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></>);
export const IconZoomIn = I(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4-4M11 8v6M8 11h6" /></>);
export const IconZoomOut = I(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4-4M8 11h6" /></>);
export const IconFlipH = I(<><path d="M12 3v18" /><path d="M8 7 3 12l5 5z" /><path d="M16 7l5 5-5 5z" /></>);
export const IconFlipV = I(<><path d="M3 12h18" /><path d="M7 8l5-5 5 5z" /><path d="M7 16l5 5 5-5z" /></>);
export const IconRotate = I(<><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></>);
export const IconEdit = I(<><path d="M4 20h4L19 9l-4-4L4 16z" /></>);
export const IconFolder = I(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></>);
export const IconImage = I(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>);
export const IconWarn = I(<><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></>);
export const IconDuplicate = I(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /><path d="M14 11v6M11 14h6" /></>);
export const IconDetach = I(<><path d="M3 10h18M3 14h7" /><path d="M14 17l3 3 4-6" /></>);
export const IconTransition = I(<><rect x="3" y="6" width="8" height="12" rx="1.5" /><rect x="13" y="6" width="8" height="12" rx="1.5" /><path d="M9 12h6" /></>);
export const IconSparkle = I(<><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" /></>);
export const IconFilter = I(<><circle cx="9" cy="10" r="5" /><circle cx="15" cy="10" r="5" /><circle cx="12" cy="15" r="5" /></>);
export const IconSnow = I(<><path d="M12 2v20M4 6l16 12M20 6 4 18" /></>);
export const IconMarker = I(<><path d="M6 3h12v12l-6 5-6-5z" /></>);
export const IconCaptions = I(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 11h4M13 11h4M7 15h7" /></>);
export const IconSticker = I(<><path d="M5 3h10l6 6v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M15 3v6h6" /><circle cx="9" cy="12" r="1" /><path d="M8 16c2 2 5 2 7 0" /></>);
