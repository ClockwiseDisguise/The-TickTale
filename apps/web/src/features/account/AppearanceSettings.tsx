import { useEffect, useRef, useState } from 'react';
import { Camera, Frame, Layers, MessageSquare, UserRound } from 'lucide-react';
import { HttpFailure } from '../../shared/network';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import type { Notify } from '../../shared/ui/useToast';
import type { UserProfile } from '../../shared/types';
import { AvatarCrop } from './AvatarCrop';
import { AvatarFrameOptions, avatarFrameSaveError } from './AvatarFrameOptions';
import { BubbleThemeOptions, bubbleThemeSaveError } from './BubbleThemeOptions';
import { CardBackOptions, cardBackSaveError } from './CardBackOptions';
import { FramedAvatar } from './FramedAvatar';
import { LobbyViewSettings } from './LobbyViewSettings';
import { MascotSettings } from './MascotSettings';
import type { ProfileTransport } from './profileTransport';
import { listAvatarFrames, listBubbleThemes, listCardBacks } from './remoteTransport';
import { useLiveCatalog } from './useLiveCatalog';
import { validateAvatar } from './validation';

const loadFrames = async () => (await listAvatarFrames()).frames;
const loadThemes = async () => (await listBubbleThemes()).themes;
const loadCardBacks = async () => (await listCardBacks()).cardBacks;

export function AppearanceSettings({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
}) {
  const frames = useLiveCatalog(loadFrames, '暂时无法读取头像框列表，请重试。');
  const themes = useLiveCatalog(loadThemes, '暂时无法读取气泡主题列表，请重试。');
  const cardBacks = useLiveCatalog(loadCardBacks, '暂时无法读取卡背列表，请重试。');
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [frameBusy, setFrameBusy] = useState(false);
  const [frameError, setFrameError] = useState('');
  const [themeBusy, setThemeBusy] = useState(false);
  const [themeError, setThemeError] = useState('');
  const [cardBackBusy, setCardBackBusy] = useState(false);
  const [cardBackError, setCardBackError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  // 保存失败后若目录成功重取，旧素材的错误提示就不再成立。
  useEffect(() => { if (frames.items) setFrameError(''); }, [frames.items]);
  useEffect(() => { if (themes.items) setThemeError(''); }, [themes.items]);
  useEffect(() => { if (cardBacks.items) setCardBackError(''); }, [cardBacks.items]);

  const equippedFrame = profile.avatarFrameId ? frames.items?.find(frame => frame.id === profile.avatarFrameId) : undefined;
  // 缓存的资料可能引用已被管理员删除的素材，按无框处理。
  const frameSelected = frames.items?.some(frame => frame.id === profile.avatarFrameId) ? profile.avatarFrameId ?? null : null;
  // 同理，目录里不存在的气泡主题按原生气泡处理。
  const themeSelected = themes.items?.some(theme => theme.id === profile.bubbleThemeId) ? profile.bubbleThemeId ?? null : null;
  // 卡背同理，目录里不存在时回落到内置卡背。
  const cardBackSelected = cardBacks.items?.some(cardBack => cardBack.id === profile.cardBackId) ? profile.cardBackId ?? null : null;

  async function chooseFrame(next: string | null) {
    if (frameBusy || !frames.items) return;
    if (next === frameSelected) return;
    setFrameBusy(true);
    setFrameError('');
    try {
      onUpdate(await transport.updateProfile(profile, { avatarFrameId: next }));
    } catch (failure) {
      setFrameError(avatarFrameSaveError(failure));
      if (failure instanceof HttpFailure && (failure.code === 'avatar-frame-disabled' || failure.code === 'avatar-frame-not-found')) frames.reload();
    } finally { setFrameBusy(false); }
  }

  async function chooseTheme(next: string | null) {
    if (themeBusy || !themes.items) return;
    if (next === themeSelected) return;
    setThemeBusy(true);
    setThemeError('');
    try {
      onUpdate(await transport.updateProfile(profile, { bubbleThemeId: next }));
    } catch (failure) {
      setThemeError(bubbleThemeSaveError(failure));
      if (failure instanceof HttpFailure && (failure.code === 'bubble-theme-disabled' || failure.code === 'bubble-theme-not-found')) themes.reload();
    } finally { setThemeBusy(false); }
  }

  async function chooseCardBack(next: string | null) {
    if (cardBackBusy || !cardBacks.items) return;
    if (next === cardBackSelected) return;
    setCardBackBusy(true);
    setCardBackError('');
    try {
      onUpdate(await transport.updateProfile(profile, { cardBackId: next }));
    } catch (failure) {
      setCardBackError(cardBackSaveError(failure));
      if (failure instanceof HttpFailure && (failure.code === 'card-back-disabled' || failure.code === 'card-back-not-found')) cardBacks.reload();
    } finally { setCardBackBusy(false); }
  }

  return <div className="settings-appearance">
    <section className="settings-section" aria-labelledby="settings-avatar-title">
      <div className="settings-section__heading"><h2 id="settings-avatar-title"><UserRound size={18} />头像</h2></div>
      <div className="settings-avatar-row">
        <FramedAvatar profile={profile} frame={equippedFrame} size={96} />
        <div>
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

    <section className="settings-section" aria-labelledby="settings-frame-title">
      <div className="settings-section__heading">
        <h2 id="settings-frame-title"><Frame size={18} />头像框</h2>
        {frameBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        {frameError && <span className="settings-section__status settings-section__status--error" role="alert">{frameError}</span>}
      </div>
      <p className="settings-section__note">头像框会叠加在头像外圈，房间内所有人可见。</p>
      {frames.items === null
        ? frames.error
          ? <div className="records-message" role="alert"><p>{frames.error}</p><button type="button" className="button button--secondary" onClick={frames.reload}>重新加载</button></div>
          : <LoadingDots label="正在读取头像框…" />
        : <AvatarFrameOptions profile={profile} frames={frames.items} selected={frameSelected} busy={frameBusy} onChoose={next => void chooseFrame(next)} />}
    </section>

    <section className="settings-section" aria-labelledby="settings-theme-title">
      <div className="settings-section__heading">
        <h2 id="settings-theme-title"><MessageSquare size={18} />气泡主题</h2>
        {themeBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        {themeError && <span className="settings-section__status settings-section__status--error" role="alert">{themeError}</span>}
      </div>
      <p className="settings-section__note">选中的气泡会出现在你发送的每条消息上，房间内所有人可见。</p>
      {themes.items === null
        ? themes.error
          ? <div className="records-message" role="alert"><p>{themes.error}</p><button type="button" className="button button--secondary" onClick={themes.reload}>重新加载</button></div>
          : <LoadingDots label="正在读取气泡主题…" />
        : <BubbleThemeOptions themes={themes.items} selected={themeSelected} busy={themeBusy} onChoose={next => void chooseTheme(next)} />}
    </section>

    <section className="settings-section" aria-labelledby="settings-card-back-title">
      <div className="settings-section__heading">
        <h2 id="settings-card-back-title"><Layers size={18} />卡背</h2>
        {cardBackBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        {cardBackError && <span className="settings-section__status settings-section__status--error" role="alert">{cardBackError}</span>}
      </div>
      <p className="settings-section__note">卡背盖在发牌时的身份牌背面；未选择时使用内置卡背。</p>
      {cardBacks.items === null
        ? cardBacks.error
          ? <div className="records-message" role="alert"><p>{cardBacks.error}</p><button type="button" className="button button--secondary" onClick={cardBacks.reload}>重新加载</button></div>
          : <LoadingDots label="正在读取卡背…" />
        : <CardBackOptions cardBacks={cardBacks.items} selected={cardBackSelected} busy={cardBackBusy} onChoose={next => void chooseCardBack(next)} />}
    </section>

    <LobbyViewSettings />
    <MascotSettings />

    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} notify={notify}
      onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); }} />}
  </div>;
}
