import { useCallback, useEffect, useState } from 'react';

export interface LiveCatalog<T> {
  items: readonly T[] | null;
  error: string;
  reload(): void;
}

/** 写入面用的素材目录：每次进入取服务器最新数据，失败时保留旧列表并可重取。 */
export function useLiveCatalog<T>(load: () => Promise<readonly T[]>, failure: string): LiveCatalog<T> {
  const [items, setItems] = useState<readonly T[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void load().then(
      next => { if (active) setItems(next); },
      () => { if (active) setError(failure); },
    );
    return () => { active = false; };
  }, [load, failure, revision]);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  return { items, error, reload };
}
