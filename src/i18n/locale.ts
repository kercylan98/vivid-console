import { messages } from './messages';

export type Locale = 'en' | 'zh-CN';
const storageKey = 'vivid_console.locale.v1';
const listeners = new Set<() => void>();

function savedLocale(): Locale {
  try {
    return window.localStorage.getItem(storageKey) === 'zh-CN' ? 'zh-CN' : 'en';
  } catch {
    return 'en';
  }
}

let locale = savedLocale();

export function getLocale(): Locale { return locale; }
export function subscribeLocale(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function initializeLocale() {
  document.documentElement.lang = locale;
  document.title = t('Vivid Console · 分布式 Actor 集群控制台');
}

export function setLocale(next: Locale) {
  if (next === locale) return;
  locale = next;
  try { window.localStorage.setItem(storageKey, next); } catch { /* 私密浏览仍可切换语言。 */ }
  initializeLocale();
  for (const listener of listeners) listener();
}

/** 只替换文案占位符，参数中的名称、地址与业务值保持原样。 */
export function t(source: string, ...values: readonly unknown[]): string {
  const key = source.trim();
  const template = locale === 'en' && Object.hasOwn(messages, key) ? messages[key] : key;
  const result = template.replace(/\{(\d+)\}/g, (placeholder, index: string) =>
    Number(index) < values.length ? String(values[Number(index)]) : placeholder
  );
  return source.slice(0, source.indexOf(key)) + result + source.slice(source.indexOf(key) + key.length);
}
