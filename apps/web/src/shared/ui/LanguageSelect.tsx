import { Languages } from 'lucide-react';
import { languageOptions, setLocale, useLocale } from '../i18n';

export function LanguageSelect() {
  const locale = useLocale();
  return <label className="language-select" title="语言 / Language">
    <Languages size={18} aria-hidden="true" />
    <span aria-hidden="true">{languageOptions.find(item => item.value === locale)?.name}</span>
    <select aria-label="语言 / Language" title="语言 / 語言 / Language" value={locale} onChange={event => setLocale(event.target.value)}>
      {languageOptions.map(({ value, name }) => <option key={value} lang={value} value={value}>{name}</option>)}
    </select>
  </label>;
}
