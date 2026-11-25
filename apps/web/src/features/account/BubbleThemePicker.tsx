import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { BubbleThemeDto } from '@ticktale/protocol';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { bubbleThemePreviewStyle } from '../../shared/bubbleThemeStyle';
import type { UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import type { ProfileTransport } from './ProfilePage';

/** 预览只露一行短句，避免长文本把选项撑成多行高。 */
const SAMPLE_TEXT = '今晚月色真美';

function saveErrorText(error: unknown) {
  if (!(error instanceof HttpFailure)) return '气泡主题更换失败，请检查网络后重试。';
  if (error.code === 'bubble-theme-disabled') return '这个气泡主题已停用，请选择其他主题。';
  if (error.code === 'bubble-theme-not-found') return '这个气泡主题已不存在，请重新选择。';
  return '气泡主题更换失败，请稍后重试。';
}

export function BubbleThemePicker({ profile, themes, loading, loadError, onRetry, transport, onUpdated, onClose, notify }: {
  profile: UserProfile; themes: BubbleThemeDto[] | null; loading: boolean; loadError: string; onRetry(): void;
  transport: ProfileTransport; onUpdated(profile: UserProfile): void; onClose(): void; notify: Notify;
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
      notify(next ? '气泡主题已更换' : '已恢复原生气泡', 'success');
      onClose();
    } catch (failure) {
      setSaveError(saveErrorText(failure));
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
          <div className="bubble-theme-options" role="radiogroup" aria-label="气泡主题">
            <button type="button" role="radio" aria-checked={selected === null} disabled={busy}
              className="bubble-theme-option" onClick={() => void choose(null)}>
              <span className="bubble-theme-option__preview" aria-hidden="true">
                <span className="bubble-theme-option__native">{SAMPLE_TEXT}</span>
              </span>
              <span>原生气泡</span>
              {selected === null && <small className="bubble-theme-option__badge">使用中</small>}
            </button>
            {themes.map(theme => <button key={theme.id} type="button" role="radio" aria-checked={selected === theme.id}
              disabled={busy || theme.disabled} className="bubble-theme-option" onClick={() => void choose(theme.id)}>
              <span className="bubble-theme-option__preview" aria-hidden="true">
                <span className="bubble-theme-option__bubble bubble-art" style={bubbleThemePreviewStyle(theme)}>
                  <span className="bubble-art__text">{SAMPLE_TEXT}</span>
                </span>
              </span>
              <span>{theme.name}</span>
              {theme.disabled
                ? <small className="bubble-theme-option__badge bubble-theme-option__badge--off">已停用</small>
                : selected === theme.id && <small className="bubble-theme-option__badge">使用中</small>}
            </button>)}
          </div>
          {themes.length === 0 && <p className="muted">管理员还没有上传可用的气泡主题。</p>}
        </>}
    {busy && <p className="records-message" role="status">正在保存…</p>}
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
  </Modal>;
}