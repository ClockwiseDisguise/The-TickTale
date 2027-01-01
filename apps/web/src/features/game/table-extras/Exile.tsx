import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ChevronRight, Hand } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { isStoryteller, type Seat } from '../model';
import type { PanelProps } from '../panels/types';
import { travelerAt } from './table';
import './exile.css';

type Props = Pick<PanelProps, 'snapshot' | 'send'>;

export function Exile({ snapshot, send, seat }: Props & { seat: Seat }) {
  const { t } = useCopy();
  const visitor = travelerAt(snapshot, seat);
  const table = snapshot.extras;
  const manual = isStoryteller(snapshot) && snapshot.manualProgression;
  const [confirming, setConfirming] = useState<string>();
  if (!visitor || !table || !seat.alive || snapshot.phase !== 'day' || snapshot.dayStage === 'complete'
      || !(snapshot.selfSeatId || manual)) return null;
  if (table.exile?.seat === seat.number) return <ExilePoll snapshot={snapshot} send={send} />;
  if (table.exiledToday?.includes(seat.number)) return <small>今天已对该旅行者发起过流放</small>;
  return <>
    <button type="button" className="button button--secondary" disabled={table.locked}
      onClick={() => setConfirming(visitor.id)}>发起流放</button>
    {confirming === visitor.id && !table.locked && <Modal period="theme" title={`流放 ${seat.number} 号 ${visitor.name}？`}
      onClose={() => setConfirming(undefined)} footer={<div className="table-actions">
        <button type="button" className="button button--secondary" onClick={() => setConfirming(undefined)}>{t('取消')}</button>
        <button type="button" className="button button--primary" onClick={() => {
          if (send({ type: 'tableAction', action: { kind: 'exile', id: visitor.id } })) setConfirming(undefined);
        }}>发起表决</button>
      </div>}>
      <p>今天只有一次流放这位旅行者的机会。所有玩家都能支持，死亡玩家不消耗死票。流放不会占用提名或处决。</p>
    </Modal>}
  </>;
}

export function ExilePoll({ snapshot, send }: Props) {
  const { t } = useCopy();
  const poll = snapshot.extras?.exile;
  const [open, setOpen] = useState<number>();
  if (!poll || snapshot.phase !== 'day') return null;
  const visitor = snapshot.extras?.travelers.find(t => t.seat === poll.seat);
  const manager = isStoryteller(snapshot);
  const self = snapshot.seats.find(s => s.id === snapshot.selfSeatId);
  const support = (seat: number, manual = false) => send({ type: 'tableAction',
    action: { kind: 'support', support: !poll.supporters.includes(seat), ...(manual ? { seat } : {}) } });
  const passed = poll.supporters.length >= poll.threshold;
  const count = `${poll.supporters.length} / ${poll.threshold} 人支持`;
  return <>
    <button type="button" className="exile-poll" onClick={() => setOpen(poll.seat)}>
      <Hand size={15} />流放 {poll.seat} 号 · {count}<ChevronRight size={15} />
    </button>
    {open === poll.seat && <Modal period="theme" title={`流放表决 · ${poll.seat} 号 ${visitor?.name ?? ''}`}
      onClose={() => setOpen(undefined)}
      footer={manager ? <div className="table-actions">
        {visitor?.role === 'deviant' && passed && <button type="button" className="button button--secondary"
          onClick={() => send({ type: 'tableAction', action: { kind: 'settleExile', spare: true } })}>免于死亡</button>}
        <button type="button" className="button button--primary"
          onClick={() => send({ type: 'tableAction', action: { kind: 'settleExile' } })}>
          {passed ? '确认流放' : '结束表决 · 未通过'}
        </button>
      </div> : self && <button type="button" className="button button--primary" onClick={() => support(self.number)}>
        {poll.supporters.includes(self.number) ? '撤回支持' : '支持流放'}
      </button>}>
      <div className="table-panel" aria-live="polite">
        <strong>{poll.proposer ? poll.proposer + ' 号' : t('说书人')}发起 · {count}</strong>
        <small>至少半数玩家支持即可通过。死亡玩家也能支持，无需消耗死票。</small>
        {manager && snapshot.manualProgression
          ? <div className="exile-voters">{snapshot.seats.map(seat =>
            <button type="button" key={seat.id} aria-pressed={poll.supporters.includes(seat.number)}
              className={`button button--${poll.supporters.includes(seat.number) ? 'primary' : 'secondary'}`}
              onClick={() => support(seat.number, true)}>{seat.number} 号</button>)}</div>
          : <p>{poll.supporters.length ? '已支持的座位　' + poll.supporters.join('、') : '暂时无人支持'}</p>}
      </div>
    </Modal>}
  </>;
}
