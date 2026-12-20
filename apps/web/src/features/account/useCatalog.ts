import { useEffect, useMemo, useState } from 'react';

/** 会话内共享的素材目录：同一份目录只请求一次，失败不缓存、下次挂载重试。 */
export interface Catalog<T> {
  peek(): readonly T[] | null;
  load(): Promise<readonly T[]>;
  prefetch(): void;
}

export function createCatalog<T extends { id: string }>(fetchItems: () => Promise<readonly T[]>): Catalog<T> {
  let cached: readonly T[] | null = null;
  let loading: Promise<readonly T[]> | null = null;

  function load(): Promise<readonly T[]> {
    if (cached) return Promise.resolve(cached);
    loading ??= fetchItems()
      .then(items => (cached = items))
      .catch(error => { loading = null; throw error; });
    return loading;
  }

  return {
    peek: () => cached,
    load,
    prefetch: () => { void load().catch(() => {}); },
  };
}

export function useCatalog<T extends { id: string }>(catalog: Catalog<T>, enabled = true): Map<string, T> | undefined {
  const [items, setItems] = useState<readonly T[] | null>(catalog.peek());
  useEffect(() => {
    if (!enabled || items) return;
    let active = true;
    void catalog.load().then(next => { if (active) setItems(next); }, () => {});
    return () => { active = false; };
  }, [catalog, enabled, items]);
  return useMemo(() => enabled && items ? new Map(items.map(item => [item.id, item])) : undefined, [enabled, items]);
}
