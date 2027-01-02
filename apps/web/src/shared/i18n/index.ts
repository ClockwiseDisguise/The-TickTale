import { useSyncExternalStore } from 'react';
import { createPreference } from '../localPreference';
import { serverMessages } from './serverMessages';
import { zhCN } from './zh-CN';
import { en } from './en';

export type Copy = typeof zhCN;

const languages = {
  'zh-CN': { name: '简体中文', copy: zhCN },
  'zh-TW': { name: '繁體中文', copy: zhCN },
  en: { name: 'English', copy: en },
};
export type Locale = keyof typeof languages;
export const languageOptions = Object.entries(languages).map(([value, { name }]) => ({ value, name }));

function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && Object.hasOwn(languages, value);
}

const preference = createPreference<Locale>({
  key: 'ticktale.locale',
  event: 'ticktale:locale',
  isValid: isLocale,
  fallback: 'zh-CN',
});

// Load OpenCC only for readers who select Traditional Chinese. Both storage events
// and the initial render can precede the first language change in this tab.
let loading: Promise<void> | undefined;
function loadTraditional() {
  return loading ??= import('./zh-TW').then(({ zhTW }) => {
    languages['zh-TW'].copy = zhTW;
    window.dispatchEvent(new Event('ticktale:locale'));
  }).catch(error => {
    loading = undefined;
    throw error;
  });
}

export function currentLocale(): Locale {
  const locale = preference.read();
  if (locale === 'zh-TW' && languages[locale].copy === zhCN) {
    void loadTraditional().catch(() => { if (preference.read() === 'zh-TW') preference.write('zh-CN'); });
    return 'zh-CN';
  }
  return locale;
}

export function setLocale(value: string) {
  if (!isLocale(value)) return;
  preference.write(value);
  if (value === 'zh-TW') return loadTraditional().catch(() => {
    if (preference.read() === value) preference.write('zh-CN');
  });
}

export function useLocale() {
  return useSyncExternalStore(preference.subscribe, currentLocale);
}

export function useCopy(): Copy {
  return languages[useLocale()].copy;
}

/** 用于异步回调和非 React 校验器。渲染时用 useCopy 订阅切换。 */
export function getCopy(): Copy {
  return languages[currentLocale()].copy;
}

/** Only interpret protocol messages, never a user-controlled field or an unknown error. */
const translatedMessages = new Set(Object.values(serverMessages));
export function serverText(message: string, code?: string, copy = getCopy()): string {
  if (!copy.english) return code || Object.hasOwn(serverMessages, message) ? copy.label(message) : message;
  if (Object.hasOwn(serverMessages, message)) return serverMessages[message]!;
  const response = /^(请求失败（|服务响应异常（HTTP )(\d+)）/.exec(message);
  if (response) return 'Request failed (HTTP ' + response[2] + '). Please try again.';
  if (translatedMessages.has(message)) return message;
  if (code && Object.hasOwn(copy.errors, code)) return copy.errors[code]!;
  return message;
}

export function errorText(error: Error & { code?: string; serverMessage?: string }, copy = getCopy()): string {
  return serverText(error.serverMessage ?? error.message, error.code, copy);
}
