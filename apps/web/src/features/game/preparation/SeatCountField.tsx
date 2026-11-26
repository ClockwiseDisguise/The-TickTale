import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { SendCommand } from '../panels/types';

/** 人数编辑保留在本地，只有确认或回车才提交。 */
export function SeatCountField({ count, min, max, disabled, send, label = '座位人数', confirmLabel = '确认座位人数' }: {
  count: number; min: number; max: number; disabled: boolean; send: SendCommand; label?: string; confirmLabel?: string;
}) {
  const [draft, setDraft] = useState(String(count));
  useEffect(() => setDraft(String(count)), [count]);
  const next = Number(draft);
  const stepsFrom = draft && Number.isInteger(next) ? next : count;
  const step = (direction: number) => setDraft(String(Math.min(max, Math.max(min, stepsFrom + direction))));
  const canCommit = !disabled && Number.isInteger(next) && next !== count && next >= min && next <= max;
  const commit = () => { if (canCommit) send({ type: 'setSeatCount', value: next }); };
  return <div className="seat-count-control">
    <label className="field seat-count-field"><span>{label}</span>
      <input type="number" inputMode="numeric" min={min} max={max} step={1} value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </label>
    <div className="seat-count-steps">
      <button type="button" className="button button--secondary" aria-label="减少座位人数" disabled={disabled || stepsFrom <= min} onClick={() => step(-1)}><Minus size={16} aria-hidden="true" /></button>
      <button type="button" className="button button--secondary" aria-label="增加座位人数" disabled={disabled || stepsFrom >= max} onClick={() => step(1)}><Plus size={16} aria-hidden="true" /></button>
    </div>
    <button type="button" className="button button--secondary" aria-label={confirmLabel} disabled={!canCommit} onClick={commit}>确认</button>
  </div>;
}
