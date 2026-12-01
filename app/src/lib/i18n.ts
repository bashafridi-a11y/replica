// Interface languages. Strings are written in English in the code and looked up with t(); a language file maps
// the English text to its translation. Anything missing falls back to English, so a new string never breaks a
// language, and tests/i18n.test.ts fails until every language has it.
import { useSyncExternalStore } from 'react';

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'ur', name: 'اردو', rtl: true },
  { code: 'ar', name: 'العربية', rtl: true },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'ja', name: '日本語' },
] as const;
export type LangCode = (typeof LANGUAGES)[number]['code'];

type Dict = Record<string, string>;
const files = import.meta.glob<{ default: Dict }>('../locales/*.json', { eager: true });
const dicts: Record<string, Dict> = {};
for (const [path, mod] of Object.entries(files)) dicts[path.replace(/^.*\/(.*)\.json$/, '$1')] = mod.default;

/** The best supported language for a browser/OS locale such as "pt-PT" or "zh-Hans-CN". */
export function matchLanguage(locale: string | undefined): LangCode {
  const l = (locale ?? 'en').toLowerCase();
  if (l.startsWith('zh')) return 'zh-CN';
  if (l.startsWith('pt')) return 'pt-BR';
  const base = l.split('-')[0];
  return (LANGUAGES.find((x) => x.code === base)?.code ?? 'en') as LangCode;
}

let current: LangCode = 'en';
const listeners = new Set<() => void>();

export function setLanguage(setting: string | undefined) {
  const next = !setting || setting === 'auto' ? matchLanguage(navigator.language) : matchLanguage(setting);
  if (next === current && document.documentElement.lang === next) return;
  current = next;
  const rtl = LANGUAGES.some((x) => x.code === next && 'rtl' in x && x.rtl);
  document.documentElement.lang = next;
  document.documentElement.dir = rtl ? 'rtl' : 'ltr';
  listeners.forEach((f) => f());
}
export const language = () => current;
export function useLanguage(): LangCode {
  return useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => current);
}

/** Translate English text; {name} placeholders are filled from vars. */
export function t(en: string, vars?: Record<string, string | number>): string {
  const s = (current !== 'en' && dicts[current]?.[en]) || en;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}
/** Marks text in data (lists, presets) for translation where it is shown; returns it unchanged. */
export const tk = (en: string) => en;
/** A count in a sentence: `one` when n is 1, otherwise `other`; both may use {n}. */
export const tn = (n: number, one: string, other: string, vars?: Record<string, string | number>) => t(n === 1 ? one : other, { n, ...vars });
