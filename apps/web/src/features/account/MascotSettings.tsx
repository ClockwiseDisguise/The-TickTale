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
  game: '只在房间和单人模拟中显示。',
  global: '在大厅、个人页和登录页也显示。',
};

export function MascotSettings() {
  const mode = useLive2DMode();
  const model = useLive2DModel();
  return <div className="profile-privacy mascot-settings">
    <div>
      <span><Flower size={16} />Live2D 看板娘</span>
      <p className="muted">{MASCOT_DESCRIPTION[mode]}</p>
      <p className="muted mascot-settings__note">可拖动移动、右下角缩放；模型、位置和偏好只保存在当前浏览器，系统开启减少动态效果时不加载。</p>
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
  </div>;
}