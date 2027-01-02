import { useEffect, useRef, useState } from 'react';
import { Undo2, EyeOff, ChevronRight, Layers } from 'lucide-react';
import type { SimulationState } from '@ticktale/protocol';
import type { SimulationSession } from '../session';
import { Modal } from '../../../shared/ui/Modal';
import { BUILT_IN_CARD_BACK } from '../../../shared/cardBack';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { DealCards } from '../../game/deal/DealCards';
import { PrivacyScreen } from './presentation';

type Turn = { seat: number; count: number; name: string; picked: boolean; left: number; done: boolean; role?: string; faction?:'good'|'evil' };

export function PassCards({ state, session, onReturn }: { state: SimulationState; session:SimulationSession; onReturn(): void }) {
  const [turn, setTurn] = useState<Turn>();
  const [name, setName] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [returning, setReturning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const generation = useRef(0);
  const role = roomRoleById(turn?.role);

  function conceal() {
    generation.current++;
    setTurn(t => t && ({ ...t, role: undefined }));
    setChoosing(false);
  }
  async function move(type: 'turn' | 'pick' | 'hide' | 'face', index?: number) {
    if (sending.current) return;
    if (type === 'hide') conceal();
    const current = generation.current;
    sending.current = true;
    setError('');
    setBusy(true);
    try {
      const {result} = await session.live({type:'draw', action:type==='turn' ? {kind:'turn'}
        : type==='pick' ? {kind:type, index:index!, seat:turn!.seat, name} : {kind:type, seat:turn!.seat}});
      const next = {...result as Turn};
      if (generation.current !== current || document.hidden) delete next.role;
      setChoosing(false);
      setTurn(next);
      setName(next.name);
    } catch (e) { setError(e instanceof Error ? e.message : '读取失败，请重试'); }
    finally { sending.current = false; setBusy(false); }
  }
  useEffect(() => {
    void move('turn');
    const stop = new AbortController();
    for (const event of ['pagehide','blur','offline']) window.addEventListener(event, conceal, {signal:stop.signal});
    document.addEventListener('visibilitychange', conceal, {signal:stop.signal});
    return () => stop.abort();
  }, []);

  if (turn?.done) return <PrivacyScreen content={null} state={state} hide={() => {}} onReturn={onReturn} />;
  const label = turn && (turn.seat + ' 号' + (name.trim() ? ' · ' + name.trim() : ''));
  if (role) return <DealCards role={role} seats={[]} guest pass={label}
    faction={turn?.faction??(role.category === 'demon' || role.category === 'minion' ? 'evil' : 'good')} onDone={() => void move('hide')} />;
  if (returning) return <div className="live-privacy"><Modal title="交还说书人" onClose={() => setReturning(false)} footer={<>
    <button className="button button--secondary" onClick={() => setReturning(false)}>继续传阅</button>
    <button className="button button--primary" onClick={onReturn}>返回说书人</button>
  </>}><p>请先把设备交还说书人。返回后保留已抽牌面，剩余 {turn?.left} 张牌将随机分发。</p></Modal></div>;
  const covered = !!turn?.picked;
  const title = !turn ? '传阅抽牌' : covered ? '已遮屏' : choosing ? label! + '，请选择一张牌' : '请交给 ' + turn.seat + ' 号玩家';
  return <div className="live-privacy live-handoff live-pass">
    <Modal title={title} dismissible={false} onClose={() => {}}
      footer={turn && !error && <>
        {choosing ? <button className="button button--ghost" disabled={busy} onClick={() => setChoosing(false)}>返回修改昵称</button>
          : covered ? <button className="button button--primary" disabled={busy} onClick={() => void move('face')}>继续查看我的身份</button>
          : <button className="button button--primary" disabled={busy} type="submit" form="seat-name"><Layers size={18}/>开始抽牌<ChevronRight size={18}/></button>}
      </>}>
      {error ? <div className="live-curtain"><p role="alert">{error}</p><button className="button button--secondary" onClick={() => void move('turn')}>重试</button></div>
        : !turn ? <p role="status">正在读取…</p>
        : covered ? <div className="live-curtain"><span><EyeOff size={36}/></span><p>{busy ? '正在遮屏…' : label + '，你的身份牌已收起。'}</p></div>
        : choosing ? <div className="live-curtain">
          <p>剩余 {turn.left} 张身份牌</p>
          <div className="live-deck">{Array.from({length:turn.left}, (_, i) =>
            <button key={i} type="button" className="deal-card deal-card--self" disabled={busy}
              aria-label={'抽第 ' + (i + 1) + ' 张牌'} onClick={() => void move('pick', i)}>
              <span className="deal-card__inner"><span className="deal-card__face deal-card__back">
                <img src={BUILT_IN_CARD_BACK} draggable={false} alt="" />
              </span></span>
            </button>)}</div>
        </div>
        : <form className="live-curtain" id="seat-name" onSubmit={e => { e.preventDefault(); setChoosing(true); }}>
          <span>{turn.seat}<small> / {turn.count}</small></span>
          <p>请按实际座位顺序，沿同一方向传阅。</p>
          <label className="field">你的昵称
            <input type="text" value={name} onChange={e => setName(e.target.value)} autoComplete="off"
              onFocus={e => e.target.select()} maxLength={24} enterKeyHint="done" placeholder={'留空使用玩家 ' + turn.seat} />
          </label>
          <button type="button" className="text-button" disabled={busy} onClick={() => setReturning(true)}><Undo2 size={15}/>交还说书人</button>
        </form>}
    </Modal>
  </div>;
}
