import { Flower } from 'lucide-react';
import { LIVE2D_MODELS } from '../live2d/models';
import {
  setLive2DMode,
  setLive2DModel,
  useLive2DMode,
  useLive2DModel,
  type Live2DMode,
} from '../live2d/preferences';

const MASCOT_OPTIONS: ReadonlyArray<{ value: Live2DMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'game', label: '仅对局中' },
  { value: 'global', label: '全局' },
];
const MASCOT_DESCRIPTION: Record<Live2DMode, string> = {
  off: '不显示 Live2D 看板娘。',
  game: '只在房间和说书助手中显示。',
  global: '在大厅、个人页和登录页也显示。',
};

export function MascotSettings() {
  const mode = useLive2DMode();
  const model = useLive2DModel();
  return <section className="settings-section mascot-settings" aria-labelledby="settings-mascot-title">
    <div className="settings-inline-row">
      <div className="settings-inline-row__copy">
        <div className="settings-section__heading"><h3 id="settings-mascot-title"><Flower size={16} />Live2D 看板娘</h3></div>
        <p className="settings-section__note">{MASCOT_DESCRIPTION[mode]}</p>
        <p className="mascot-settings__note">支持拖动位置与右下角缩放；偏好仅保存在当前浏览器，开启系统减弱动效或减少动态效果时自动隐藏。</p>
      </div>
      <div className="mascot-settings__controls">
        <div className="mascot-settings__row">
          <span>显示</span>
          <div className="profile-visibility-options" role="radiogroup" aria-label="Live2D 看板娘显示范围">
            {MASCOT_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
              aria-checked={mode === option.value} onClick={() => setLive2DMode(option.value)}>
              {option.label}
            </button>)}
          </div>
        </div>
        <div className="mascot-settings__row">
          <span>模型</span>
          <div className="profile-visibility-options" role="radiogroup" aria-label="Live2D 看板娘模型">
            {LIVE2D_MODELS.map(option => <button key={option.id} type="button" role="radio"
              aria-checked={model === option.id} onClick={() => setLive2DModel(option.id)}>
              {option.label}
            </button>)}
          </div>
        </div>
      </div>
    </div>
  </section>;
}