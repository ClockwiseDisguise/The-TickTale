import { createContext, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { SimulationState } from '@ticktale/protocol';
import type { RoomSnapshot } from '../game/model';
import { playerName } from '../game/text/playerName';
import { Disclosure } from '../../shared/ui/Disclosure';
import { notify } from '../../shared/ui/useToast';

type Controls = { view: NonNullable<SimulationState['nightObservation']>; setOpen(open: boolean): Promise<void> };
export const NightObservationContext = createContext<Controls | undefined>(undefined);

/** Adjusting one's eyes is always optional. It is never a task on the action deck. */
export function NightEyes({ view, setOpen, seats }: Controls & { seats: RoomSnapshot['seats'] }) {
  const [busy, setBusy] = useState(false);
  const name = (n: number) => playerName(n, seats.find(s => s.number === n)?.name);
  async function toggle() {
    setBusy(true);
    try { await setOpen(!view.open); }
    catch (error) { notify(error instanceof Error ? error.message : '夜晚状态已变化，请重试。', 'error'); }
    finally { setBusy(false); }
  }
  const status = view.complete ? '本夜已结束'
    : !view.open ? '你已闭眼'
    : view.together.length ? '你与' + view.together.map(name).join('、') + '一同醒来'
    : view.awake.length ? '你看到' + view.awake.map(name).join('、') + '醒着' : '你已睁眼，暂时没人醒着';
  return <div className="night-eyes">
    <div className="night-eyes__controls">
      {view.open ? <Eye size={18} /> : <EyeOff size={18} />}
      <span role="status">{status}</span>
      {!view.complete && <button type="button" className="button button--ghost" disabled={busy} onClick={toggle}>
        {view.open ? '闭眼' : '睁眼'}
      </button>}
    </div>
    {view.seen.length > 0 && <Disclosure title="本夜所见" count={view.seen.length} headingLevel={4}>
      <ol className="night-observations" aria-label="本夜所见">
        {view.seen.map(({ seat, targets }, i) => <li key={i}>
          <strong>{name(seat)}</strong>{targets.length ? ' 指向 ' + targets.map(name).join('、') : ' 醒来'}
        </li>)}
      </ol>
    </Disclosure>}
  </div>;
}
