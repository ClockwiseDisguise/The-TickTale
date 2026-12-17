import type { AvatarFrameDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { Avatar } from '../../shared/ui/Avatar';
import { compactCatalogOrder } from '../../shared/ui/CompactControls';
import type { UserProfile } from '../../shared/types';
import { FramedAvatar } from './FramedAvatar';

export function avatarFrameSaveError(error: unknown) {
  if (!(error instanceof HttpFailure)) return '头像框更换失败，请检查网络后重试。';
  if (error.code === 'avatar-frame-disabled') return '这个头像框已停用，请选择其他头像框。';
  if (error.code === 'avatar-frame-not-found') return '这个头像框已不存在，请重新选择。';
  return '头像框更换失败，请稍后重试。';
}

export function AvatarFrameOptions({ profile, frames, selected, busy, onChoose, limit }: {
  profile: UserProfile; frames: readonly AvatarFrameDto[]; selected: string | null; busy: boolean;
  onChoose(next: string | null): void; limit?: number;
}) {
  const previewSize = limit === undefined ? 64 : 40;
  const choices = [
    {
      selected: selected === null,
      node: <button key="native" type="button" role="radio" aria-checked={selected === null} disabled={busy}
        className="avatar-frame-option" onClick={() => onChoose(null)}>
        <span className="avatar-frame-option__preview"><Avatar profile={profile} size={previewSize} /></span>
        <span>无框</span>
        {selected === null && <small className="avatar-frame-option__badge">使用中</small>}
      </button>,
    },
    ...frames.map(frame => ({
      selected: selected === frame.id,
      node: <button key={frame.id} type="button" role="radio" aria-checked={selected === frame.id}
        disabled={busy || frame.disabled} className="avatar-frame-option" onClick={() => onChoose(frame.id)}>
        <span className="avatar-frame-option__preview"><FramedAvatar profile={profile} frame={frame} size={previewSize} /></span>
        <span>{frame.name}</span>
        {frame.disabled
          ? <small className="avatar-frame-option__badge avatar-frame-option__badge--off">已停用</small>
          : selected === frame.id && <small className="avatar-frame-option__badge">使用中</small>}
      </button>,
    })),
  ];
  const shown = limit === undefined ? choices : compactCatalogOrder(choices, choice => choice.selected, limit);
  return <>
    <div className={`avatar-frame-options${limit === undefined ? '' : ' avatar-frame-options--compact'}`} role="radiogroup" aria-label="头像框">
      {shown.map(choice => choice.node)}
    </div>
    {frames.length === 0 && <p className="muted">管理员还没有上传可用的头像框。</p>}
  </>;
}