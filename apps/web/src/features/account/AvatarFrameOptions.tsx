import { useCopy } from '../../shared/i18n';
import type { AvatarFrameDto } from '@ticktale/protocol';
import { Avatar } from '../../shared/ui/Avatar';
import type { UserProfile } from '../../shared/types';
import { AssetOptions, createAssetSaveError } from './AssetOptions';
import { FramedAvatar } from './FramedAvatar';

export const avatarFrameSaveError = createAssetSaveError({
  codePrefix: 'avatar-frame',
  network: '头像框更换失败，请检查网络后重试。',
  disabled: '这个头像框已停用，请选择其他头像框。',
  notFound: '这个头像框已不存在，请重新选择。',
  fallback: '头像框更换失败，请稍后重试。',
});

export function AvatarFrameOptions({ profile, frames, selected, busy, onChoose, limit }: {
  profile: UserProfile; frames: readonly AvatarFrameDto[]; selected: string | null; busy: boolean;
  onChoose(next: string | null): void; limit?: number;
}) {
  const { look } = useCopy();
  return <AssetOptions items={frames} selected={selected} busy={busy} onChoose={onChoose} limit={limit}
    prefix="avatar-frame" groupLabel={look.frame} nativeLabel={look.none} emptyText={look.emptyFrames}
    renderNativePreview={size => <Avatar profile={profile} size={size} />}
    renderItemPreview={(frame, size) => <FramedAvatar profile={profile} frame={frame} size={size} />} />;
}
