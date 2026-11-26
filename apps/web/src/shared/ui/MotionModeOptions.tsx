import type { MotionMode } from '../motionMode';

const MODES = ['subtle', 'dramatic'] as const;

export function MotionModeOptions({ labelId, mode, onChange, compact = false }: {
  labelId: string;
  mode: MotionMode;
  onChange(next: MotionMode): void;
  compact?: boolean;
}) {
  const labels = compact ? ['克制', '戏剧'] : ['克制灵动', '戏剧沉浸'];
  return <div className="profile-visibility-options motion-mode-options" role="radiogroup" aria-labelledby={labelId}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'subtle' : event.key === 'End' || mode === 'subtle' ? 'dramatic' : 'subtle';
      onChange(next);
      event.currentTarget.querySelectorAll('button')[MODES.indexOf(next)]?.focus();
    }}>
    {MODES.map((option, index) => <button key={option} type="button" role="radio"
      aria-checked={mode === option} tabIndex={mode === option ? 0 : -1} onClick={() => onChange(option)}>
      {labels[index]}
    </button>)}
  </div>;
}
