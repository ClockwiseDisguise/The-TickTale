import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Languages, Settings } from 'lucide-react';
import { languageOptions, setLocale, useCopy, useLocale } from '../i18n';
import { Modal } from './Modal';

export function LanguageSettings({ compact = false }: { compact?: boolean }) {
  const { t } = useCopy();
  const locale = useLocale();
  const id = useId();
  if (compact) return <label className="table-config__row">
    <span>{t('界面语言')}</span>
    <select value={locale} onChange={event => setLocale(event.target.value)}>
      {languageOptions.map(({ value, name }) => <option key={value} lang={value} value={value}>{name}</option>)}
    </select>
  </label>;
  return <section className="settings-section settings-inline-row language-settings" aria-labelledby={id}>
    <div className="settings-section__heading"><h3 id={id}><Languages size={16} />{t('界面语言')}</h3></div>
    <div className="theme-options" role="radiogroup" aria-labelledby={id}>
      {languageOptions.map(({ value, name }) => <label key={value} lang={value}>
        <input className="sr-only" type="radio" name={id} value={value}
          checked={locale === value} onChange={() => setLocale(value)} />
        <span>{name}</span>
      </label>)}
    </div>
  </section>;
}

// 登录、邀请和独立百科没有个人设置页，弹窗切换无需离开当前内容。
export function LocalSettingsButton() {
  const { nav, t } = useCopy();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="text-button local-settings" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Settings size={16} aria-hidden="true" />{nav.settings}
    </button>
    {open && createPortal(<Modal title={nav.settings} onClose={() => setOpen(false)}>
      <LanguageSettings />
      <p className="settings-section__note">{t('这些设置仅保存在当前浏览器，不会随账号同步。')}</p>
    </Modal>, document.body)}
  </>;
}
