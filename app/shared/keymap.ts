// Keyboard layouts: Keepframe's own, and ones that follow Premiere Pro and Final Cut Pro for the commands Keepframe
// has, so editors coming from them keep their habits. A combo is "mod+shift+k" style: mod is Ctrl (Cmd on a Mac).
import { tk } from './tk';

export const COMMANDS = {
  playPause: tk('Play / pause'),
  play: tk('Play'),
  pause: tk('Pause'),
  frameBack: tk('Back one frame'),
  frameFwd: tk('Forward one frame'),
  framesBack: tk('Back several frames'),
  framesFwd: tk('Forward several frames'),
  prevEdit: tk('Previous cut'),
  nextEdit: tk('Next cut'),
  start: tk('Go to start'),
  end: tk('Go to end'),
  split: tk('Split at playhead'),
  delete: tk('Delete'),
  undo: tk('Undo'),
  redo: tk('Redo'),
  cut: tk('Cut'),
  copy: tk('Copy'),
  paste: tk('Paste'),
  duplicate: tk('Duplicate'),
  selectAll: tk('Select all'),
  deselect: tk('Deselect'),
  marker: tk('Add or remove marker'),
  snapping: tk('Snapping on/off'),
  toolSelect: tk('Select tool'),
  toolRoll: tk('Roll tool'),
  toolSlip: tk('Slip tool'),
  toolSlide: tk('Slide tool'),
  zoomIn: tk('Zoom in'),
  zoomOut: tk('Zoom out'),
  zoomFit: tk('Fit the timeline'),
  export: tk('Export'),
  compound: tk('Make compound clip'),
  markIn: tk('Mark in (source)'),
  markOut: tk('Mark out (source)'),
  insertEdit: tk('Insert source at playhead'),
  overwriteEdit: tk('Overwrite with source at playhead'),
  appendEdit: tk('Append source to the end'),
} as const;
export type Command = keyof typeof COMMANDS;
export type KeymapId = 'keepframe' | 'premiere' | 'finalcut';

const common: Record<string, Command> = {
  'mod+z': 'undo', 'mod+shift+z': 'redo', 'mod+y': 'redo', 'mod+x': 'cut', 'mod+c': 'copy', 'mod+v': 'paste', 'mod+a': 'selectAll',
  space: 'playPause', arrowleft: 'frameBack', arrowright: 'frameFwd', home: 'start', end: 'end', escape: 'deselect',
  delete: 'delete', backspace: 'delete', arrowup: 'prevEdit', arrowdown: 'nextEdit', 'alt+g': 'compound', i: 'markIn', o: 'markOut',
};

export const KEYMAPS: Record<KeymapId, { label: string; framesStep: number; keys: Record<string, Command> }> = {
  keepframe: {
    label: 'Keepframe',
    framesStep: 30,
    keys: { ...common, ',': 'insertEdit', '.': 'overwriteEdit', 'shift+>': 'appendEdit', 'mod+d': 'duplicate', 'mod+b': 'split', s: 'split', 'mod+e': 'export', 'mod+=': 'zoomIn', 'mod++': 'zoomIn', 'mod+-': 'zoomOut', 'shift+z': 'zoomFit', 'shift+arrowleft': 'framesBack', 'shift+arrowright': 'framesFwd', n: 'snapping', m: 'marker', a: 'toolSelect', r: 'toolRoll', y: 'toolSlip', u: 'toolSlide' },
  },
  premiere: {
    label: tk('Premiere Pro style'),
    framesStep: 5,
    keys: { ...common, ',': 'insertEdit', '.': 'overwriteEdit', 'mod+k': 'split', c: 'split', 'mod+m': 'export', '=': 'zoomIn', '-': 'zoomOut', '\\': 'zoomFit', 'shift+arrowleft': 'framesBack', 'shift+arrowright': 'framesFwd', s: 'snapping', m: 'marker', v: 'toolSelect', n: 'toolRoll', y: 'toolSlip', u: 'toolSlide', k: 'pause', l: 'play', 'shift+delete': 'delete' },
  },
  finalcut: {
    label: tk('Final Cut Pro style'),
    framesStep: 10,
    keys: { ...common, w: 'insertEdit', d: 'overwriteEdit', e: 'appendEdit', 'mod+b': 'split', b: 'split', 'mod+d': 'duplicate', 'mod+e': 'export', 'mod+=': 'zoomIn', 'mod++': 'zoomIn', 'mod+-': 'zoomOut', 'shift+z': 'zoomFit', 'shift+arrowleft': 'framesBack', 'shift+arrowright': 'framesFwd', n: 'snapping', m: 'marker', a: 'toolSelect', t: 'toolRoll', k: 'pause', l: 'play' },
  },
};

/** The combo a key press makes, in keymap form. `mac`: Cmd is the main modifier. */
export function comboOf(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): string {
  let k = e.key.toLowerCase();
  if (k === ' ') k = 'space';
  if (['control', 'meta', 'alt', 'shift'].includes(k)) return '';
  const mods = [(mac ? e.metaKey : e.ctrlKey) && 'mod', e.altKey && 'alt', e.shiftKey && !(k.length === 1 && k === '+') && 'shift'].filter(Boolean);
  return [...mods, k].join('+');
}

/** Each command's keys in a layout, for the shortcut list. */
export function keysFor(id: KeymapId): Partial<Record<Command, string[]>> {
  const out: Partial<Record<Command, string[]>> = {};
  for (const [combo, cmd] of Object.entries(KEYMAPS[id].keys)) (out[cmd] ??= []).push(combo);
  return out;
}

/** A combo for people: "Ctrl+Shift+Z" / "⌘⇧Z". */
export function prettyCombo(combo: string, mac: boolean): string {
  const names: Record<string, string> = { space: 'Space', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', escape: 'Esc', delete: 'Del', backspace: '⌫', home: 'Home', end: 'End' };
  const parts = combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+');
  return parts
    .map((x) => (x === 'mod' ? (mac ? '⌘' : 'Ctrl') : x === 'shift' ? (mac ? '⇧' : 'Shift') : x === 'alt' ? (mac ? '⌥' : 'Alt') : names[x] ?? x.toUpperCase()))
    .join(mac ? '' : '+');
}
