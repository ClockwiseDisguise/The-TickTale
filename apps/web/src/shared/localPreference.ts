export interface PreferenceConfig<T extends string> {
  key: string;
  event: string;
  isValid: (value: unknown) => value is T;
  fallback: T;
}

export interface Preference<T extends string> {
  read(): T;
  write(value: T): void;
  subscribe(onChange: () => void): () => void;
}

/** 浏览器本地偏好：写入 localStorage，跨标签页通过 storage 事件同步。 */
export function createPreference<T extends string>({ key, event, isValid, fallback }: PreferenceConfig<T>): Preference<T> {
  let memory: T | null = null;

  const read = (): T => {
    if (typeof window === 'undefined') return fallback;
    try {
      const value = window.localStorage.getItem(key);
      return isValid(value) ? value : fallback;
    } catch {
      return memory ?? fallback;
    }
  };

  const write = (value: T): void => {
    memory = value;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The in-memory preference still applies while storage is unavailable.
    }
    window.dispatchEvent(new Event(event));
  };

  const subscribe = (onChange: () => void): (() => void) => {
    const handleStorage = (storage: StorageEvent) => {
      if (storage.key === key || storage.key === null) onChange();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(event, onChange);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(event, onChange);
    };
  };

  return { read, write, subscribe };
}
