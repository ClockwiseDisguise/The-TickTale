import { useSyncExternalStore } from 'react';
import { createPreference } from '../localPreference';
import { zhCN } from './zh-CN';
import { en } from './en';

export type Copy = typeof zhCN;

const languages = {
  'zh-CN': { name: '简体中文', copy: zhCN },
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

export function setLocale(value: string) {
  if (isLocale(value)) preference.write(value);
}

export function useLocale() {
  return useSyncExternalStore(preference.subscribe, preference.read);
}

export function useCopy(): Copy {
  return languages[useLocale()].copy;
}

/** 用于异步回调和非 React 校验器。渲染时用 useCopy 订阅切换。 */
export function getCopy(): Copy {
  return languages[preference.read()].copy;
}

/** 仅翻译已识别的接口错误码。保留未知错误及动态消息的服务端原文。 */
export function errorText(error: Error & { code?: string }, copy = getCopy()): string {
  const { code } = error;
  return code && Object.hasOwn(copy.errors, code) ? copy.errors[code]! : error.message;
}
