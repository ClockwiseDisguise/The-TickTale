import { useCopy } from '../../shared/i18n';
import { useRef, useState } from 'react';
import { Camera, Frame, MessageSquare, UserRound } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { useBubbleThemes } from '../account/useBubbleThemes';
import { useAvatarFrames } from '../account/useAvatarFrames';
import { BubbleThemeOptions, bubbleThemeSaveError } from '../account/BubbleThemeOptions';
import { AvatarFrameOptions, avatarFrameSaveError } from '../account/AvatarFrameOptions';
import { AvatarCrop } from '../account/AvatarCrop';
import { FramedAvatar } from '../account/FramedAvatar';
import { MascotSettings } from '../account/MascotSettings';
import { validateAvatar } from '../account/validation';
import type { ProfileTransport } from '../account/profileTransport';
import type { UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { TourStage } from './TourStage';

/** 第 4 步：头像、头像框、气泡主题与 Live2D 都能在向导里直接生效，右侧聊天演示实时预览。 */
export function PersonalizeStep({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
}) {
  const { look } = useCopy();
  const themes = useBubbleThemes();
  const themeList = themes ? [...themes.values()] : null;
  const currentTheme = profile.bubbleThemeId ? themes?.get(profile.bubbleThemeId) : undefined;
  const frames = useAvatarFrames();
  const frameList = frames ? [...frames.values()] : null;
  // 缓存的资料可能引用已被管理员删除的素材，按无框处理。
  const currentFrame = frameList?.find(frame => frame.id === profile.avatarFrameId);
  const selectedFrame = currentFrame?.id ?? null;
  const [busy, setBusy] = useState(false);
  const [frameBusy, setFrameBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function choose(next: string | null) {
    if (busy || (profile.bubbleThemeId ?? null) === next) return;
    setBusy(true);
    try { onUpdate(await transport.updateProfile(profile, { bubbleThemeId: next })); }
    catch (failure) { notify(bubbleThemeSaveError(failure), 'error'); }
    finally { setBusy(false); }
  }

  async function chooseFrame(next: string | null) {
    if (frameBusy || selectedFrame === next) return;
    setFrameBusy(true);
    try { onUpdate(await transport.updateProfile(profile, { avatarFrameId: next })); }
    catch (failure) { notify(avatarFrameSaveError(failure), 'error'); }
    finally { setFrameBusy(false); }
  }

  return <div className="welcome-personalize">
    <section className="welcome-panel">
      <p className="eyebrow">MAKE IT YOURS</p>
      <h1 tabIndex={-1} className="welcome-panel__title welcome-step__title">{look.title}</h1>
      <p className="welcome-panel__lead">{look.intro}</p>

      <div className="welcome-setting-card">
        <div className="welcome-setting-card__heading"><UserRound size={17} /><h2>{look.avatar}</h2></div>
        <div className="welcome-avatar-row">
          <FramedAvatar profile={profile} frame={currentFrame} size={72} />
          <div>
            <button type="button" className="button button--secondary" onClick={() => fileInput.current?.click()}><Camera size={16} />{look.change}</button>
            <p className="welcome-setting-card__note">{look.format}</p>
          </div>
        </div>
      </div>

      <div className="welcome-setting-card">
        <div className="welcome-setting-card__heading"><Frame size={17} /><h2>{look.frame}</h2>
          {frameBusy && <span className="welcome-setting-card__saving" role="status">{look.saving}</span>}
        </div>
        <p className="welcome-setting-card__note">{look.frameHint}</p>
        {frameList
          ? <AvatarFrameOptions profile={profile} frames={frameList} selected={selectedFrame} busy={frameBusy} onChoose={next => void chooseFrame(next)} />
          : <LoadingDots label={look.framesLoading} className="loading-state--compact" />}
      </div>

      <div className="welcome-setting-card">
        <div className="welcome-setting-card__heading"><MessageSquare size={17} /><h2>{look.bubbles}</h2>
          {busy && <span className="welcome-setting-card__saving" role="status">{look.saving}</span>}
        </div>
        <p className="welcome-setting-card__note">{look.bubbleHint}</p>
        {themeList
          ? <BubbleThemeOptions themes={themeList} selected={profile.bubbleThemeId ?? null} busy={busy} onChoose={next => void choose(next)} />
          : <LoadingDots label={look.bubbleLoading} className="loading-state--compact" />}
      </div>

      <MascotSettings />
    </section>

    <aside className="welcome-personalize__preview">
      <p className="welcome-demo-caption">{look.preview}</p>
      <TourStage profile={profile} panel="chat" theme={currentTheme} frame={currentFrame} compact ownChatFirst />
    </aside>

    <input ref={fileInput} type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp" aria-label={look.file}
      onChange={event => {
        const file = event.target.files?.[0];
        if (file) { const invalid = validateAvatar(file); if (invalid) notify(invalid, 'error'); else setCropFile(file); }
        event.target.value = '';
      }} />
    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} notify={notify}
      onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); }} />}
  </div>;
}
