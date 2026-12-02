import { describe, expect, it } from 'vitest';
import { COMMANDS, comboOf, KEYMAPS, keysFor, prettyCombo } from '../shared/keymap';

const ev = (key: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

describe('keyboard layouts', () => {
  it('reads key presses as combos (Ctrl on Windows/Linux, Cmd on Mac)', () => {
    expect(comboOf(ev('Z', { ctrlKey: true, shiftKey: true }), false)).toBe('mod+shift+z');
    expect(comboOf(ev('z', { metaKey: true }), true)).toBe('mod+z');
    expect(comboOf(ev('z', { ctrlKey: true }), true)).toBe('z'); // Ctrl isn't the main key on a Mac
    expect(comboOf(ev(' '), false)).toBe('space');
    expect(comboOf(ev('+', { ctrlKey: true, shiftKey: true }), false)).toBe('mod++');
    expect(comboOf(ev('Shift', { shiftKey: true }), false)).toBe('');
  });

  it('each layout follows its editor for the common commands', () => {
    expect(KEYMAPS.premiere.keys['mod+k']).toBe('split');
    expect(KEYMAPS.premiere.keys.n).toBe('toolRoll');
    expect(KEYMAPS.premiere.keys.s).toBe('snapping');
    expect(KEYMAPS.finalcut.keys['mod+b']).toBe('split');
    expect(KEYMAPS.finalcut.keys.t).toBe('toolRoll');
    expect(KEYMAPS.finalcut.keys.n).toBe('snapping');
    for (const k of Object.values(KEYMAPS)) {
      expect(k.keys.space).toBe('playPause');
      expect(k.keys['mod+z']).toBe('undo');
      for (const cmd of Object.values(k.keys)) expect(COMMANDS[cmd]).toBeTruthy();
    }
  });

  it('lists keys per command and shows them nicely', () => {
    expect(keysFor('keepframe').delete).toEqual(['delete', 'backspace']);
    expect(prettyCombo('mod+shift+z', false)).toBe('Ctrl+Shift+Z');
    expect(prettyCombo('mod+shift+z', true)).toBe('⌘⇧Z');
    expect(prettyCombo('mod++', false)).toBe('Ctrl++');
    expect(prettyCombo('arrowleft', false)).toBe('←');
  });
});
