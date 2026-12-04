import { readFileSync } from 'node:fs';

export type Lang = 'de' | 'en';
const load = (l: Lang): Record<string, string> => JSON.parse(readFileSync(new URL(`../locales/${l}.json`, import.meta.url), 'utf8'));
export const LOCALES: Record<Lang, Record<string, string>> = { de: load('de'), en: load('en') };

/** t('de', 'timer.set', { name: 'Pizza' }) -> string with {name} replaced. Falls back to English, then the key. */
export function t(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const s = LOCALES[lang][key] ?? LOCALES.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

/** "de" -> "Deutsch". Anything that is not a short language code (the model may write "German") is shown as is. */
export function languageName(code: string, lang: Lang): string {
  if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(code)) return code;
  return new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
}

export const usd = (n: number, lang: Lang, digits = 2) =>
  new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
