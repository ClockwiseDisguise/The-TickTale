import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { AvatarFrameDto } from '@ticktale/protocol';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { AvatarFrameOptions, avatarFrameSaveError } from './AvatarFrameOptions';
import type { ProfileTransport } from './profileTransport';

export function AvatarFramePicker({ profile, frames, loading, loadError, onRetry, transport, onUpdated, onClose }: {
  profile: UserProfile; frames: AvatarFrameDto[] | null; loading: boolean; loadError: string; onRetry(): void;
  transport: ProfileTransport; onUpdated(profile: UserProfile): void; onClose(): void;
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
      onClose();
    } catch (failure) {
      setSaveError(avatarFrameSaveError(failure));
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
        : <AvatarFrameOptions profile={profile} frames={frames} selected={selected} busy={busy} onChoose={next => void choose(next)} />}
    {busy && <p className="records-message" role="status">正在保存…</p>}
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
  </Modal>;
}
