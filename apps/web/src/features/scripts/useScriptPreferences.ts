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
      if (current === request.current) setError('读取收藏和常用剧本失败。');
    });
    return () => { request.current++; };
  }, [enabled, reload]);

  function save(next: ScriptPreferences) {
    if (!enabled || !preferences || saving) return;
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
        setError(latest ? '其他页面已修改收藏或常用，已刷新列表，请重新操作。' : '收藏或常用已变更，请重新读取。');
        return;
      }
      setPreferences(preferences);
      setError('保存失败，已恢复上次的收藏和常用顺序。');
    }).finally(() => {
      if (current === request.current) setSaving(false);
    });
  }

  return { preferences, saving, error, save, retry: () => setReload(value => value + 1) };
}
