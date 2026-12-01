import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS helper shared with the translators' workflow
import { i18nKeys } from '../scripts/i18n-keys.mjs';
import { LANGUAGES, matchLanguage } from '../src/lib/i18n';

const keys: string[] = i18nKeys();
const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();

describe('interface languages', () => {
  it('finds the interface text', () => {
    expect(keys.length).toBeGreaterThan(500);
    expect(keys).toContain('Export video');
    expect(keys).toContain('{n} filler sounds removed');
  });

  for (const { code } of LANGUAGES.filter((l) => l.code !== 'en')) {
    it(`${code}: every string translated, placeholders intact`, () => {
      const file = path.join(__dirname, '..', 'src', 'locales', `${code}.json`);
      const dict: Record<string, string> = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(keys.filter((k) => !dict[k]?.trim())).toEqual([]);
      for (const k of keys) expect(holes(dict[k]), `${code}: ${k}`).toEqual(holes(k));
      // nothing left over from removed strings
      expect(Object.keys(dict).filter((k) => !keys.includes(k))).toEqual([]);
    });
  }

  it('picks the closest language for the computer', () => {
    expect(matchLanguage('es-MX')).toBe('es');
    expect(matchLanguage('pt-PT')).toBe('pt-BR');
    expect(matchLanguage('zh-Hans-CN')).toBe('zh-CN');
    expect(matchLanguage('ur-PK')).toBe('ur');
    expect(matchLanguage('sw-KE')).toBe('en');
  });
});
