import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { replaceView } from './viewHistory';

const ViewScope = createContext<string | undefined>(undefined);
export function ViewStateProvider({ scope, children }: { scope?: string; children: ReactNode }) {
  return <ViewScope.Provider value={scope}>{children}</ViewScope.Provider>;
}

export const isString = (value: unknown): value is string => typeof value === 'string';
export const isOffset = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function stringFields<T extends Record<string, string>>(defaults: T) {
  const keys = Object.keys(defaults);
  return (value: unknown): value is T => isRecord(value) && Object.keys(value).length === keys.length
    && keys.every(key => isString(value[key]));
}

export const isOption = (value: unknown, options: Record<string, unknown>): value is string =>
  isString(value) && (value === '' || Object.hasOwn(options, value));

/** 只保存浏览条件和标识，不缓存服务端数据、凭据或编辑表单。 */
export function useViewState<T>(name: string, initial: T, valid: (value: unknown) => value is T, restore = true) {
  const scope = useContext(ViewScope);
  const key = scope ? `ticktale.view.v1.${scope}.${name}` : undefined;
  const [value, setValue] = useState<T>(() => {
    if (!restore) return initial;
    try {
      const raw = key ? sessionStorage.getItem(key) : null;
      const saved: unknown = raw ? JSON.parse(raw) : undefined;
      return valid(saved) ? saved : initial;
    } catch { return initial; }
  });
  useEffect(() => {
    if (!key) return;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* 禁用存储时仍可正常浏览。 */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function useHashTab<T extends string>(page: string, parse: (hash: string) => T | undefined, fallback: T, initial?: T) {
  const [tab, setTab] = useState(() => parse(location.hash) ?? initial ?? fallback);
  useEffect(() => {
    const sync = () => {
      if (location.hash.slice(1).split(/[/?]/)[0] === page) setTab(parse(location.hash) ?? fallback);
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
  }, [page, parse, fallback]);
  function change(next: T) {
    setTab(next);
    if (location.hash.slice(1).split(/[/?]/)[0] === page) {
      replaceView({ accountPage: page }, `#${page}/${next}`);
    }
  }
  return [tab, change] as const;
}
