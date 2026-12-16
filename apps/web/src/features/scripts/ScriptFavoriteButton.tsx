import { useState } from 'react';
import { Star } from 'lucide-react';
import type { ScriptPreferences } from '@ticktale/protocol';
import { Modal } from '../../shared/ui/Modal';
import './script-favorite.css';

export function ScriptFavoriteButton({ script, preferences, saving, save }: {
  script: { id: string; name: string };
  preferences: ScriptPreferences | null;
  saving: boolean;
  save(next: ScriptPreferences): void;
}) {
  const [confirm, setConfirm] = useState(false);
  const favorite = !!preferences?.favorites.includes(script.id);
  const label = (favorite ? '取消收藏' : '收藏') + script.name;
  function toggle() {
    if (!preferences) return;
    setConfirm(false);
    const { favorites, pinned } = preferences;
    save(favorite
      ? { favorites: favorites.filter(id => id !== script.id), pinned: pinned.filter(id => id !== script.id) }
      : { favorites: [...favorites, script.id], pinned });
  }
  return <>
    <button type="button" className="icon-button script-favorite" aria-pressed={favorite} title={label} aria-label={label}
      disabled={!preferences || saving} onClick={() => preferences?.pinned.includes(script.id) ? setConfirm(true) : toggle()}>
      <Star size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
    {confirm && <Modal title="取消收藏" onClose={() => setConfirm(false)} footer={<>
      <button type="button" className="button button--secondary" onClick={() => setConfirm(false)}>取消</button>
      <button type="button" className="button button--primary" onClick={toggle}>确定</button>
    </>}>取消收藏也会将《{script.name}》移出常用剧本。</Modal>}
  </>;
}
