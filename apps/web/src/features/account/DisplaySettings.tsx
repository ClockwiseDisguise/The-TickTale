import { useCopy } from '../../shared/i18n';
import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Palette, Sun } from 'lucide-react';
import { CircleSpeedLines } from '../../shared/ui/icons';
import { LanguageSettings } from '../../shared/ui/LanguageSettings';
import { theme } from '../../shared/theme';
import {
  setReduceMotion,
  useReduceMotionPreference,
} from '../../shared/motionPreference';
import { LobbyViewSettings } from './LobbyViewSettings';
import { MascotSettings } from './MascotSettings';

function ThemeSettings() {
  const { t } = useCopy();
  const current = useSyncExternalStore(theme.subscribe, theme.read);
  return <section className="settings-section settings-inline-row" aria-labelledby="settings-color-title">
    <div className="settings-inline-row__copy">
      <div className="settings-section__heading"><h3 id="settings-color-title"><Palette size={16} />{t('界面主题')}</h3></div>
      <p className="settings-section__note">{t('默认跟随浏览器外观，不影响对局昼夜。')}</p>
    </div>
    <div className="theme-options" role="radiogroup" aria-labelledby="settings-color-title">
      {([['system', t('系统'), Monitor], ['light', t('浅色'), Sun], ['dark', t('深色'), Moon]] as const).map(([value, label, Icon]) =>
        <label key={value}>
          <input className="sr-only" type="radio" name="theme" value={value}
            checked={current === value} onChange={() => theme.write(value)} />
          <span><Icon size={16} aria-hidden="true" />{label}</span>
        </label>)}
    </div>
  </section>;
}

function MotionSettings() {
  const { t } = useCopy();
  const enabled = useReduceMotionPreference() === 'on';
  return <section className="settings-section settings-inline-row motion-settings" aria-labelledby="settings-motion-title">
    <div className="settings-inline-row__copy">
      <div className="settings-section__heading"><h3 id="settings-motion-title"><CircleSpeedLines size={16} />{t('减少动态效果')}</h3></div>
      <p className="settings-section__note">{t('开启后关闭页面过渡与动画；系统已开启减弱动效时始终生效。')}</p>
    </div>
    <button type="button" className="settings-switch" role="switch" aria-checked={enabled}
      aria-labelledby="settings-motion-title" onClick={() => setReduceMotion(enabled ? 'off' : 'on')}>
      <span className="settings-switch__track" aria-hidden="true"><span className="settings-switch__thumb" /></span>
    </button>
  </section>;
}

export function DisplaySettings() {
  const { t } = useCopy();
  return <div className="settings-appearance">
    <div className="settings-panel-header">
      <h2>{t('显示')}</h2>
      <p>{t('这些设置仅保存在当前浏览器，不会随账号同步。')}</p>
    </div>
    <LanguageSettings />
    <ThemeSettings />
    <MotionSettings />
    <LobbyViewSettings />
    <MascotSettings />
  </div>;
}
