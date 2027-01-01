import { useCopy } from '../../shared/i18n';
import { useState } from 'react';
import { BookOpen, Check, Shuffle } from 'lucide-react';
import type { LoadingAnimation } from '@ticktale/core';
import { designs } from '../../shared/ui/loading-designs';
import { LoadingEmblem } from '../../shared/ui/LoadingDots';

const choices = [...designs, ['random', '随机'] as const];

export function LoadingAnimationOptions({ selected, busy, onChoose }: {
  selected: LoadingAnimation; busy: boolean; onChoose(next: LoadingAnimation): void;
}) {
  const { t, label } = useCopy();
  const [hovered, setHovered] = useState<LoadingAnimation | null>(null);
  return <section className="settings-section" aria-labelledby="settings-loading-title">
    <div className="settings-section__heading">
      <h3 id="settings-loading-title"><BookOpen size={16} />{t('加载动画')}</h3>
      {busy && <span className="settings-section__status" role="status">{t('正在保存…')}</span>}
    </div>
    <p className="settings-section__note">{t('默认显示「翻页之书」。选「随机」后，每次加载时随机播放一款动画。')}</p>
    <div className="loading-animation-options" role="radiogroup" aria-labelledby="settings-loading-title"
      onPointerLeave={() => setHovered(null)}>
      {choices.map(choice => {
        const [id, name] = choice;
        return <label key={id} className="loading-animation-option"
          onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(id); }}>
          <input className="sr-only" type="radio" name="loading-animation" value={id}
            checked={selected === id} disabled={busy} onChange={() => onChoose(id)} />
          <span className="loading-animation-option__preview" aria-hidden="true">
            {choice[0] === 'random' ? <Shuffle size={26} /> : <LoadingEmblem design={choice} paused={(hovered ?? selected) !== id} />}
          </span>
          {label(name)}
          {selected === id && <Check className="loading-animation-option__check" size={14} aria-hidden="true" />}
        </label>;
      })}
    </div>
  </section>;
}
