import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpFailure } from '../../shared/network';

/** 刷新只淘汰旧的读取请求，权限失效或离开页面还要忽略正在进行的写入结果。 */
export function useAdminList<T>(load: () => Promise<T[]>, loadFailure: string, onForbidden: () => void) {
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const loadSequence = useRef(0);
  const permissionEpoch = useRef(0);

  const clearForbiddenData = useCallback((error: unknown) => {
    if (!(error instanceof HttpFailure) || error.status !== 403) return false;
    loadSequence.current++;
    permissionEpoch.current++;
    setItems(null);
    onForbidden();
    setLoadError('管理权限已失效，请重新登录管理员账号。');
    setLoading(false);
    return true;
  }, [onForbidden]);

  const refresh = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError('');
    try {
      const next = await load();
      if (sequence === loadSequence.current) setItems(next);
    } catch (error) {
      if (sequence === loadSequence.current && !clearForbiddenData(error)) setLoadError(loadFailure);
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [load, loadFailure, clearForbiddenData]);

  useEffect(() => {
    void refresh();
    return () => {
      loadSequence.current++;
      permissionEpoch.current++;
    };
  }, [refresh]);

  async function write<Result>(request: () => Promise<Result>, success: (result: Result) => void, failure: (error: unknown) => void) {
    if (writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    try {
      const result = await request();
      if (epoch !== permissionEpoch.current) return;
      success(result);
      void refresh();
    } catch (error) {
      if (epoch === permissionEpoch.current && !clearForbiddenData(error)) failure(error);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return { items, setItems, busy, loading, loadError, refresh, write };
}
