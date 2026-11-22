import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { AvatarFrameDto } from '@ticktale/protocol';
import { Avatar } from '../../shared/ui/Avatar';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { FramedAvatar } from './FramedAvatar';
import type { ProfileTransport } from './ProfilePage';

function saveErrorText(error: unknown) {
  if (!(error instanceof HttpFailure)) return '头像框更换失败，请检查网络后重试。';
  if (error.code === 'avatar-frame-disabled') return '这个头像框已停用，请选择其他头像框。';
  if (error.code === 'avatar-frame-not-found') return '这个头像框已不存在，请重新选择。';
  return '头像框更换失败，请稍后重试。';
}

export function AvatarFramePicker({ profile, frames, loading, loadError, onRetry, transport, onUpdated, onClose, notify }: {
  profile: UserProfile; frames: AvatarFrameDto[] | null; loading: boolean; loadError: string; onRetry(): void;
  transport: ProfileTransport; onUpdated(profile: UserProfile): void; onClose(): void; notify: Notify;
}) {
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const current = profile.avatarFrameId ?? null;
  // 缓存的资料可能引用已被管理员删除的素材，按无框处理。
  const selected = frames?.some(frame => frame.id === current) ? current : null;

  async function choose(next: string | null) {
    if (busy) return;
    if (next === selected) { onClose(); return; }
    setBusy(true);
    setSaveError('');
    try {
      const updated = await transport.updateProfile(profile, { avatarFrameId: next });
      onUpdated(updated);
      notify(next ? '头像框已更换' : '已取消头像框', 'success');
      onClose();
    } catch (failure) {
      setSaveError(saveErrorText(failure));
      if (failure instanceof HttpFailure && (failure.code === 'avatar-frame-disabled' || failure.code === 'avatar-frame-not-found')) onRetry();
    } finally { setBusy(false); }
  }

  return <Modal title="选择头像框" dismissible={!busy} onClose={onClose}
    footer={<button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>关闭</button>}>
    <p className="muted">选择一个头像框戴在头像上，也可以随时取消。</p>
    {loadError && frames === null
      ? <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={onRetry}>重新加载</button></div>
      : loading || !frames
        ? <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取头像框…</p>
        : <>
          <div className="avatar-frame-options" role="radiogroup" aria-label="头像框">
            <button type="button" role="radio" aria-checked={selected === null} disabled={busy}
              className="avatar-frame-option" onClick={() => void choose(null)}>
              <span className="avatar-frame-option__preview"><Avatar profile={profile} size={64} /></span>
              <span>无框</span>
              {selected === null && <small className="avatar-frame-option__badge">使用中</small>}
            </button>
            {frames.map(frame => <button key={frame.id} type="button" role="radio" aria-checked={selected === frame.id}
              disabled={busy || frame.disabled} className="avatar-frame-option" onClick={() => void choose(frame.id)}>
              <span className="avatar-frame-option__preview"><FramedAvatar profile={profile} frame={frame} size={64} /></span>
              <span>{frame.name}</span>
              {frame.disabled
                ? <small className="avatar-frame-option__badge avatar-frame-option__badge--off">已停用</small>
                : selected === frame.id && <small className="avatar-frame-option__badge">使用中</small>}
            </button>)}
          </div>
          {frames.length === 0 && <p className="muted">管理员还没有上传可用的头像框。</p>}
        </>}
    {busy && <p className="records-message" role="status">正在保存…</p>}
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
  </Modal>;
}