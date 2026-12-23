import { useEffect, useRef, useState } from 'react';
import type { ScriptPreferences } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { scriptsApi } from './transport';

export function useScriptPreferences(enabled: boolean) {
  const [preferences, setPreferences] = useState<ScriptPreferences | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    const current = ++request.current;
    setPreferences(null);
    setError('');
    setSaving(false);
    if (!enabled) return;
    scriptsApi.preferences().then(data => {
      if (current === request.current) setPreferences(data);
    }).catch(() => {
      if (current === request.current) setError('读取收藏剧本失败。');
    });
    return () => { request.current++; };
  }, [enabled, reload]);

  function toggle(id: string) {
    if (!enabled || !preferences || saving) return;
    // 旧版置顶项是收藏的子集。兼容旧存档，取消收藏时同步移除对应的旧标记。
    const { favorites, pinned } = preferences;
    const next = favorites.includes(id)
      ? { favorites: favorites.filter(item => item !== id), pinned: pinned.filter(item => item !== id) }
      : { favorites: [...favorites, id], pinned };
    const current = ++request.current;
    setSaving(true);
    setPreferences(next);
    setError('');
    scriptsApi.savePreferences(next, preferences).then(data => {
      if (current === request.current) setPreferences(data);
    }).catch(async failure => {
      if (current !== request.current) return;
      if (failure instanceof HttpFailure && failure.status === 409) {
        const latest = await scriptsApi.preferences().catch(() => null);
        if (current !== request.current) return;
        setPreferences(latest);
        setError(latest ? '其他页面已修改收藏，已刷新列表，请重新操作。' : '收藏已变更，请重新读取。');
        return;
      }
      setPreferences(preferences);
      setError('保存失败，已恢复上次的收藏。');
    }).finally(() => {
      if (current === request.current) setSaving(false);
    });
  }

  return { ids: preferences?.favorites, saving, error, toggle, retry: () => setReload(value => value + 1) };
}
