import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { CompactPicker } from '../../shared/ui/CompactControls';
import { useRef, useState } from 'react';
import { Camera, Frame, Layers, MessageCircleHeart, UserRound } from 'lucide-react';
import { HttpFailure } from '../../shared/network';
import type { Notify } from '../../shared/ui/useToast';
import type { ProfilePatch, UserProfile } from '../../shared/types';
import { AvatarCrop } from './AvatarCrop';
import { AvatarFrameOptions, avatarFrameSaveError } from './AvatarFrameOptions';
import { BubbleThemeOptions, bubbleThemeSaveError } from './BubbleThemeOptions';
import { CardBackOptions, cardBackSaveError } from './CardBackOptions';
import { FramedAvatar } from './FramedAvatar';
import type { ProfileTransport } from './profileTransport';
import { listAvatarFrames, listBubbleThemes, listCardBacks } from './remoteTransport';
import { useLiveCatalog } from './useLiveCatalog';
import { validateAvatar } from './validation';

const loadFrames = async () => (await listAvatarFrames()).frames;
const loadThemes = async () => (await listBubbleThemes()).themes;
const loadCardBacks = async () => (await listCardBacks()).cardBacks;

// 手机端显示两行：头像框/卡背每行 4 个，气泡主题每行 2 个。
const FRAME_LIMIT = 8;
const THEME_LIMIT = 4;
const CARD_BACK_LIMIT = 8;

/** 三套装扮共享的选择流程：忙碌/未加载/重复选择直接返回，保存失败时提示文案并按错误码刷新目录。 */
function useAppearanceChoice({ patch, current, loaded, saveError, retryCodes, reload, profile, transport, onUpdate, notify }: {
  patch(next: string | null): ProfilePatch;
  current: string | null;
  loaded: boolean;
  saveError(error: unknown): string;
  retryCodes: readonly string[];
  reload(): void;
  profile: UserProfile;
  transport: ProfileTransport;
  onUpdate(profile: UserProfile): void;
  notify: Notify;
}) {
  const [busy, setBusy] = useState(false);
  async function choose(next: string | null) {
    if (busy || !loaded) return;
    if (next === current) return;
    setBusy(true);
    try {
      onUpdate(await transport.updateProfile(profile, patch(next)));
    } catch (failure) {
      notify(saveError(failure), 'error');
      if (failure instanceof HttpFailure && failure.code !== undefined && retryCodes.includes(failure.code)) reload();
    } finally { setBusy(false); }
  }
  return { busy, choose };
}

export function AppearanceSettings({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const frames = useLiveCatalog(loadFrames, '暂时无法读取头像框列表，请重试。');
  const themes = useLiveCatalog(loadThemes, '暂时无法读取气泡主题列表，请重试。');
  const cardBacks = useLiveCatalog(loadCardBacks, '暂时无法读取卡背列表，请重试。');
  const [cropFile, setCropFile] = useState<File | null>(null);

  const equippedFrame = profile.avatarFrameId ? frames.items?.find(frame => frame.id === profile.avatarFrameId) : undefined;
  // 缓存的资料可能引用已被管理员删除的素材，按无框处理。
  const frameSelected = frames.items?.some(frame => frame.id === profile.avatarFrameId) ? profile.avatarFrameId ?? null : null;
  // 同理，目录里不存在的气泡主题按原生气泡处理。
  const themeSelected = themes.items?.some(theme => theme.id === profile.bubbleThemeId) ? profile.bubbleThemeId ?? null : null;
  // 卡背同理，目录里不存在时回落到内置卡背。
  const cardBackSelected = cardBacks.items?.some(cardBack => cardBack.id === profile.cardBackId) ? profile.cardBackId ?? null : null;

  const { busy: frameBusy, choose: chooseFrame } = useAppearanceChoice({
    patch: next => ({ avatarFrameId: next }),
    current: frameSelected,
    loaded: frames.items !== null,
    saveError: avatarFrameSaveError,
    retryCodes: ['avatar-frame-disabled', 'avatar-frame-not-found'],
    reload: frames.reload,
    profile, transport, onUpdate, notify,
  });
  const { busy: themeBusy, choose: chooseTheme } = useAppearanceChoice({
    patch: next => ({ bubbleThemeId: next }),
    current: themeSelected,
    loaded: themes.items !== null,
    saveError: bubbleThemeSaveError,
    retryCodes: ['bubble-theme-disabled', 'bubble-theme-not-found'],
    reload: themes.reload,
    profile, transport, onUpdate, notify,
  });
  const { busy: cardBackBusy, choose: chooseCardBack } = useAppearanceChoice({
    patch: next => ({ cardBackId: next }),
    current: cardBackSelected,
    loaded: cardBacks.items !== null,
    saveError: cardBackSaveError,
    retryCodes: ['card-back-disabled', 'card-back-not-found'],
    reload: cardBacks.reload,
    profile, transport, onUpdate, notify,
  });
  const fileInput = useRef<HTMLInputElement>(null);

  return <div className="settings-appearance">
    <div className="settings-panel-header">
      <h2>装扮</h2>
      <p>头像、头像框、气泡主题与卡背随账号保存，换设备登录后仍然生效。</p>
    </div>
    <section className="settings-section" aria-labelledby="settings-avatar-title">
      <div className="settings-section__heading"><h3 id="settings-avatar-title"><UserRound size={16} />头像</h3></div>
      <div className="settings-avatar-row">
        <FramedAvatar profile={profile} frame={equippedFrame} size={compact ? 44 : 84} />
        <div className="settings-avatar-row__body">
          <p className="settings-section__note">JPG / PNG / GIF / WebP，最大 8MB；保存时会自动裁剪并压缩。</p>
          <button type="button" className="button button--secondary button--small" onClick={() => fileInput.current?.click()}><Camera size={15} />更换头像</button>
        </div>
        <input ref={fileInput} type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp" aria-label="选择头像图片"
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) { const error = validateAvatar(file); if (error) notify(error, 'error'); else setCropFile(file); }
            event.target.value = '';
          }} />
      </div>
    </section>

    <CompactPicker title="头像框" icon={<Frame size={16} />} busy={frameBusy} loadingLabel="正在读取头像框…"
      note="头像框会叠加在头像外圈，房间内所有人可见。" error={frames.items === null ? frames.error : ''}
      onRetry={frames.reload} capacity={FRAME_LIMIT} total={frames.items ? frames.items.length + 1 : undefined}
      renderOptions={compact => <AvatarFrameOptions profile={profile} frames={frames.items ?? []} selected={frameSelected}
        busy={frameBusy} onChoose={next => void chooseFrame(next)} limit={compact ? FRAME_LIMIT : undefined} />} />

    <CompactPicker title="气泡主题" icon={<MessageCircleHeart size={16} />} busy={themeBusy} loadingLabel="正在读取气泡主题…"
      note="选中的气泡会出现在你发送的每条消息上，房间内所有人可见。" error={themes.items === null ? themes.error : ''}
      onRetry={themes.reload} capacity={THEME_LIMIT} total={themes.items ? themes.items.length + 1 : undefined}
      renderOptions={compact => <BubbleThemeOptions themes={themes.items ?? []} selected={themeSelected}
        busy={themeBusy} onChoose={next => void chooseTheme(next)} limit={compact ? THEME_LIMIT : undefined} />} />

    <CompactPicker title="卡背" icon={<Layers size={16} />} busy={cardBackBusy} loadingLabel="正在读取卡背…"
      note="卡背盖在发牌时的身份牌背面；未选择时使用内置卡背。" error={cardBacks.items === null ? cardBacks.error : ''}
      onRetry={cardBacks.reload} capacity={CARD_BACK_LIMIT} total={cardBacks.items ? cardBacks.items.length + 1 : undefined}
      renderOptions={compact => <CardBackOptions cardBacks={cardBacks.items ?? []} selected={cardBackSelected}
        busy={cardBackBusy} onChoose={next => void chooseCardBack(next)} limit={compact ? CARD_BACK_LIMIT : undefined} />} />

    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} notify={notify}
      onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); }} />}
  </div>;
}
