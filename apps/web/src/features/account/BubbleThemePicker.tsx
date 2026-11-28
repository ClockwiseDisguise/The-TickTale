import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { BubbleThemeDto } from '@ticktale/protocol';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { BubbleThemeOptions, bubbleThemeSaveError } from './BubbleThemeOptions';
import type { ProfileTransport } from './profileTransport';

export function BubbleThemePicker({ profile, themes, loading, loadError, onRetry, transport, onUpdated, onClose }: {
  profile: UserProfile; themes: BubbleThemeDto[] | null; loading: boolean; loadError: string; onRetry(): void;
  transport: ProfileTransport; onUpdated(profile: UserProfile): void; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const current = profile.bubbleThemeId ?? null;
  // 缓存的资料可能引用已被管理员删除的素材，按原生气泡处理。
  const selected = themes?.some(theme => theme.id === current) ? current : null;

  async function choose(next: string | null) {
    if (busy) return;
    if (next === selected) { onClose(); return; }
    setBusy(true);
    setSaveError('');
    try {
      const updated = await transport.updateProfile(profile, { bubbleThemeId: next });
      onUpdated(updated);
      onClose();
    } catch (failure) {
      setSaveError(bubbleThemeSaveError(failure));
      if (failure instanceof HttpFailure && (failure.code === 'bubble-theme-disabled' || failure.code === 'bubble-theme-not-found')) onRetry();
    } finally { setBusy(false); }
  }

  return <Modal title="选择气泡主题" dismissible={!busy} onClose={onClose}
    footer={<button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>关闭</button>}>
    <p className="muted">选中的气泡会出现在你发送的每条消息上，房间内所有人可见</p>
    {loadError && themes === null
      ? <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={onRetry}>重新加载</button></div>
      : loading || !themes
        ? <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取气泡主题…</p>
        : <>
          <BubbleThemeOptions themes={themes} selected={selected} busy={busy} onChoose={next => void choose(next)} />
        </>}
    {busy && <p className="records-message" role="status">正在保存…</p>}
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
  </Modal>;
}
