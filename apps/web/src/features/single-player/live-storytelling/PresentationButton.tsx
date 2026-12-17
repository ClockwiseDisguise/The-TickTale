import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, Moon, Sun, VenetianMask } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { notify } from '../../../shared/ui/useToast';
import { ShowInformation } from './ShowInformation';
import { LiveSeatButton } from './LiveSeatButton';
import { playerName } from '../../game/text/playerName';
import type { RoomSnapshot } from '../../game/model';
import { useLive } from './context';
import type { Presentation } from './presentation';

export function PresentationButton({ snapshot, book = false }: { snapshot: RoomSnapshot; book?: boolean }) {
  const live = useLive();
  const [open, setOpen] = useState(false);

  if (!live || !live.state.snapshot.game) return null;
  const close = () => setOpen(false);
  async function prepare(number: number) {
    if (!live) return;
    try {
      const grant = snapshot.grimoire;
      if (grant?.id && grant.state === 'ready') await live.act(number, 'grimoire.open', { grantId: grant.id });
      const entry = (await live.read(number)).find(item => item.book && item.book.id === grant?.id);
      if (!entry) throw new Error('魔典展示已结束。');
      live.show(entry);
    } catch (error) { notify(error instanceof Error ? error.message : '暂时无法展示，请重试。', 'error'); }
  }
  return <>
    <button type="button" className="live-tool" disabled={live.busy || snapshot.network.connection !== 'connected'}
      onClick={() => book && snapshot.grimoire ? void prepare(snapshot.grimoire.actorSeat) : setOpen(true)}>
      <Eye size={16} />{book ? '展示魔典' : snapshot.phase === 'setup' ? '给玩家看' : '玩家信息'}
    </button>
    {open && <PlayerInformation snapshot={snapshot} close={close} />}
  </>;
}

function PlayerInformation({ snapshot, close }: {
  snapshot: RoomSnapshot; close(): void;
}) {
  const live = useLive()!;
  const [seat, setSeat] = useState<number>();
  const [choices, setChoices] = useState<Presentation[]>();
  const name = (id: number) => playerName(id, snapshot.seats.find(s => s.number === id)?.name);
  useEffect(() => {
    if (!seat) return;
    let active = true;
    live.read(seat).then(items => {
      if (active) setChoices(items.filter(item => item.info).reverse());
    }).catch(error => {
      if (!active) return;
      setChoices([]);
      notify(error instanceof Error ? error.message : '读取失败，请重试。', 'error');
    });
    return () => { active = false; };
  }, [seat]);
  return <Modal title={seat ? name(seat) : '选择玩家'} onClose={close}
      period={snapshot.phase === 'night' ? 'night' : 'day'} footer={choices && <button type="button" className="back-link"
        onClick={() => { setSeat(undefined); setChoices(undefined); }}><ArrowLeft size={16} />重新选择玩家</button>}>
      <div className="live-picker">
        {seat && !choices ? <p role="status">正在读取…</p> : choices ? <>
          {!choices.length && <p className="muted">当前没有可展示的信息。</p>}
          {choices.map(item => {
            const { info } = item;
            if (!info) return null;
            const day = info.phaseKey?.startsWith('D');
            const Icon = info.channel === 'setup' ? VenetianMask : day ? Sun : Moon;
            return <div className="live-message" key={info.id}>
              <Icon size={22} strokeWidth={1.5} />
              <span>{info.phaseKey && <small>第 {info.round} {day ? '天' : '夜'}</small>}{info.text}</span>
              <ShowInformation seat={item.seat} phaseKey={info.phaseKey} messageKey={item.messageKey} onHandoff={close} />
            </div>;
          })}
        </> : <div className="live-seats" role="group" aria-label="选择玩家">
          {snapshot.seats.map(s => <LiveSeatButton key={s.id} seat={s} aria-label={name(s.number)}
            disabled={live.busy} onClick={() => setSeat(s.number)} />)}
        </div>}
      </div>
    </Modal>;
}
