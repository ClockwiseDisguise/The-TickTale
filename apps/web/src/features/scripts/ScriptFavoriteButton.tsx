import { useCopy } from '../../shared/i18n';
import { Star } from 'lucide-react';
import type { useScriptPreferences } from './useScriptPreferences';
import './script-favorite.css';

export function ScriptFavoriteButton({ script, favorites }: {
  script: { id: string; name: string };
  favorites: ReturnType<typeof useScriptPreferences>;
}) {
  const { t } = useCopy();
  const favorite = !!favorites.ids?.includes(script.id);
  const label = (favorite ? t('取消收藏') : t('收藏')) + script.name;
  return <button type="button" className="icon-button script-favorite" aria-pressed={favorite} title={label} aria-label={label}
    disabled={!favorites.ids || favorites.saving} onClick={() => favorites.toggle(script.id)}>
    <Star size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
  </button>;
}
