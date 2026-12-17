import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { CompactPicker } from '../../shared/ui/CompactControls';
import { BUILT_IN_CARD_BACK } from '../../shared/cardBack';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Camera, Frame, Layers, MessageSquare, Moon, Palette, Sparkles, Sun, UserRound } from 'lucide-react';
import { theme } from '../../shared/theme';
import {
  setReduceMotion,
  useReduceMotionPreference,
} from '../../shared/motionPreference';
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

function ThemeSettings() {
  const current = useSyncExternalStore(theme.subscribe, theme.read);
  return <section className="settings-section settings-inline-row" aria-labelledby="settings-color-title">
    <div className="settings-inline-row__copy">
      <div className="settings-section__heading"><h3 id="settings-color-title"><Palette size={16} />界面主题</h3></div>
      <p className="settings-section__note">仅保存在当前浏览器，不影响对局昼夜。</p>
    </div>
    <div className="theme-options" role="radiogroup" aria-labelledby="settings-color-title">
      {([['light', '浅色', Sun], ['dark', '深色', Moon]] as const).map(([value, label, Icon]) =>
        <label key={value}>
          <input className="sr-only" type="radio" name="theme" value={value}
            checked={current === value} onChange={() => theme.write(value)} />
          <span><Icon size={16} aria-hidden="true" />{label}</span>
        </label>)}
    </div>
  </section>;
}

function MotionSettings() {
  const enabled = useReduceMotionPreference() === 'on';
  return <section className="settings-section settings-inline-row" aria-labelledby="settings-motion-title">
    <div className="settings-inline-row__copy">
      <div className="settings-section__heading"><h3 id="settings-motion-title"><Sparkles size={16} />减少动态效果</h3></div>
      <p className="settings-section__note">开启后关闭页面过渡与动画；系统已开启减弱动效时始终生效。仅保存在当前浏览器。</p>
    </div>
    <button type="button" className="settings-switch" role="switch" aria-checked={enabled}
      aria-labelledby="settings-motion-title" onClick={() => setReduceMotion(enabled ? 'off' : 'on')}>
      <span className="settings-switch__track" aria-hidden="true"><span className="settings-switch__thumb" /></span>
    </button>
  </section>;
}

export function AppearanceSettings({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const frames = useLiveCatalog(loadFrames, '暂时无法读取头像框列表，请重试。');
  const themes = useLiveCatalog(loadThemes, '暂时无法读取气泡主题列表，请重试。');
  const cardBacks = useLiveCatalog(loadCardBacks, '暂时无法读取卡背列表，请重试。');
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [frameBusy, setFrameBusy] = useState(false);
  const [themeBusy, setThemeBusy] = useState(false);
  const [cardBackBusy, setCardBackBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const equippedFrame = profile.avatarFrameId ? frames.items?.find(frame => frame.id === profile.avatarFrameId) : undefined;
  const bubble = themes.items?.find(item => item.id === profile.bubbleThemeId);
  const back = cardBacks.items?.find(item => item.id === profile.cardBackId);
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
    try {
      onUpdate(await transport.updateProfile(profile, { avatarFrameId: next }));
    } catch (failure) {
      notify(avatarFrameSaveError(failure), 'error');
      if (failure instanceof HttpFailure && (failure.code === 'avatar-frame-disabled' || failure.code === 'avatar-frame-not-found')) frames.reload();
    } finally { setFrameBusy(false); }
  }

  async function chooseTheme(next: string | null) {
    if (themeBusy || !themes.items) return;
    if (next === themeSelected) return;
    setThemeBusy(true);
    try {
      onUpdate(await transport.updateProfile(profile, { bubbleThemeId: next }));
    } catch (failure) {
      notify(bubbleThemeSaveError(failure), 'error');
      if (failure instanceof HttpFailure && (failure.code === 'bubble-theme-disabled' || failure.code === 'bubble-theme-not-found')) themes.reload();
    } finally { setThemeBusy(false); }
  }

  async function chooseCardBack(next: string | null) {
    if (cardBackBusy || !cardBacks.items) return;
    if (next === cardBackSelected) return;
    setCardBackBusy(true);
    try {
      onUpdate(await transport.updateProfile(profile, { cardBackId: next }));
    } catch (failure) {
      notify(cardBackSaveError(failure), 'error');
      if (failure instanceof HttpFailure && (failure.code === 'card-back-disabled' || failure.code === 'card-back-not-found')) cardBacks.reload();
    } finally { setCardBackBusy(false); }
  }

  return <div className="settings-appearance">
    <div className="settings-panel-header">
      <h2>外观设置</h2>
      <p>自定义界面主题、头像、装扮素材与大厅偏好。</p>
    </div>
    <ThemeSettings />
    <MotionSettings />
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

    <CompactPicker title="头像框" icon={<Frame size={16} />} busy={frameBusy} current={frames.error ? '读取失败' : !frames.items ? '读取中…' : equippedFrame?.name ?? '无框'}
      preview={<FramedAvatar profile={profile} frame={equippedFrame} size={30} />}>
      <section className="settings-section" aria-labelledby="settings-frame-title">
        <div className="settings-section__heading">
          <h3 id="settings-frame-title"><Frame size={16} />头像框</h3>
          {frameBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        </div>
        <p className="settings-section__note">头像框会叠加在头像外圈，房间内所有人可见。</p>
        {frames.items === null
          ? frames.error
            ? <div className="records-message" role="alert"><p>{frames.error}</p><button type="button" className="button button--secondary" onClick={frames.reload}>重新加载</button></div>
            : <LoadingDots label="正在读取头像框…" />
          : <AvatarFrameOptions profile={profile} frames={frames.items} selected={frameSelected} busy={frameBusy} onChoose={next => void chooseFrame(next)} />}
      </section>
    </CompactPicker>

    <CompactPicker title="气泡主题" icon={<MessageSquare size={16} />} busy={themeBusy} current={themes.error ? '读取失败' : !themes.items ? '读取中…' : bubble?.name ?? '原生气泡'}
      preview={bubble && <img src={bubble.url} alt="" />}>
      <section className="settings-section" aria-labelledby="settings-theme-title">
        <div className="settings-section__heading">
          <h3 id="settings-theme-title"><MessageSquare size={16} />气泡主题</h3>
          {themeBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        </div>
        <p className="settings-section__note">选中的气泡会出现在你发送的每条消息上，房间内所有人可见。</p>
        {themes.items === null
          ? themes.error
            ? <div className="records-message" role="alert"><p>{themes.error}</p><button type="button" className="button button--secondary" onClick={themes.reload}>重新加载</button></div>
            : <LoadingDots label="正在读取气泡主题…" />
          : <BubbleThemeOptions themes={themes.items} selected={themeSelected} busy={themeBusy} onChoose={next => void chooseTheme(next)} />}
      </section>
    </CompactPicker>

    <CompactPicker title="卡背" icon={<Layers size={16} />} busy={cardBackBusy} current={cardBacks.error ? '读取失败' : !cardBacks.items ? '读取中…' : back?.name ?? '内置卡背'}
      preview={<img src={back?.url ?? BUILT_IN_CARD_BACK} alt="" />}>
      <section className="settings-section" aria-labelledby="settings-card-back-title">
        <div className="settings-section__heading">
          <h3 id="settings-card-back-title"><Layers size={16} />卡背</h3>
          {cardBackBusy && <span className="settings-section__status" role="status">正在保存…</span>}
        </div>
        <p className="settings-section__note">卡背盖在发牌时的身份牌背面；未选择时使用内置卡背。</p>
        {cardBacks.items === null
          ? cardBacks.error
            ? <div className="records-message" role="alert"><p>{cardBacks.error}</p><button type="button" className="button button--secondary" onClick={cardBacks.reload}>重新加载</button></div>
            : <LoadingDots label="正在读取卡背…" />
          : <CardBackOptions cardBacks={cardBacks.items} selected={cardBackSelected} busy={cardBackBusy} onChoose={next => void chooseCardBack(next)} />}
      </section>
    </CompactPicker>

    <LobbyViewSettings />
    <MascotSettings />

    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} notify={notify}
      onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); }} />}
  </div>;
}
