import { actionCardSchema, grimoireSchema, type SimulationState } from '@ticktale/protocol';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, EyeOff, Fingerprint, LockKeyhole } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { InformationContent } from '../../game/night/NightInformation';
import { informationContent, renderInformation } from '../../game/journal/journalRendering';
import type { NightInformation } from '../../game/night/types';
import type { Seat } from '../../game/model';
import { playerName } from '../../game/text/playerName';
import { RoleName } from '../../game/text/GameText';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { GameDto } from '@ticktale/protocol';
import { messageKey } from '../../game/actions/storytellerTimeline';

export type Presentation = {
  sessionId: string; seat: number; seats: Seat[]; info?: NightInformation; messageKey?: string; book?: GameDto['grimoire'];
};

// React 的 touchstart 是被动监听。只在按住按钮上阻止原生长按选词，保留松手和系统取消时的遮屏。
export function preventHoldMenu(button: HTMLButtonElement | null) {
  if (!button) return;
  const controller = new AbortController();
  const options = { passive: false, signal: controller.signal };
  button.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') event.preventDefault();
  }, options);
  for (const type of ['touchstart', 'selectstart', 'contextmenu']) {
    button.addEventListener(type, event => event.preventDefault(), options);
  }
  return () => controller.abort();
}

// Only a fresh recipient projection can supply the answer. No host card or secret seat is passed through.
export function readPresentation(seat: number, { state, result }: { state: SimulationState; result: unknown }): Presentation[] {
  if (!result || typeof result !== 'object' || !('seat' in result) || result.seat !== seat) throw new Error('展示对象已变化');
  const seats: Seat[] = state.snapshot.room.members.flatMap(m => m.seat === null ? [] : [{
    id: String(m.seat), number: m.seat, name: m.displayName, avatar: m.avatar ?? undefined,
    alive: true, online: true, deadVoteUsed: false,
  }]);
  const name = (n: number) => playerName(n, seats.find(s => s.number === n)?.name);
  const base = { sessionId: state.id, seats, seat };
  const entries: Presentation[] = [];
  if ('grimoire' in result && result.grimoire) {
    const book = grimoireSchema.parse(result.grimoire);
    if (book.actorSeat === seat && book.state === 'viewing' && book.players) entries.push({ ...base, book });
  }
  for (const card of actionCardSchema.array().parse('actionCards' in result ? result.actionCards : [])) {
    if (card.viewer !== 'player' || card.content.type !== 'information') continue;
    const message = card.content.message;
    const info = informationContent(message, {
      id: card.cardId, eventId: card.eventId, channel: 'ability', messageType: message.type, phaseKey: card.phaseKey,
      round: Number(card.phaseKey.slice(1)), sourceRoleId: message.type === 'abilityState' ? card.displayRoleId ?? '' : '',
      sourceLabel: '收到的信息', playerIds: [],
      text: renderInformation(message, name),
    });
    entries.push({ ...base, info, messageKey: messageKey(message) });
  }
  if ('identity' in result && result.identity && typeof result.identity === 'object'
    && 'role' in result.identity && typeof result.identity.role === 'string'
    && 'alignment' in result.identity && (result.identity.alignment === 'evil' || result.identity.alignment === 'good')) {
    const id = roleById(result.identity.role);
    if (id) entries.unshift({ ...base, info: {
      id: 'current-identity', channel: 'setup', messageType: 'identity', round: 0,
      sourceRoleId: id.id, roleId: id.id, alignment: result.identity.alignment, playerIds: [], text: '当前身份 · ' + id.name,
    } });
  }
  return entries;
}

export function RecipientContent({ content }: { content: Presentation }) {
  const { info, book, seats } = content;
  if (info) {
    // The host sees the selected pair in the picker. The player only needs the answer.
    const answer = info.messageType === 'demonAmongTwo' ? { ...info, playerIds: [] } : info;
    return <InformationContent info={answer} seats={seats} showDescription={info.value === undefined && info.messageType !== 'identity'} />;
  }
  return <ul className="live-book">{book?.players?.map(row =>
    <li key={row.seat}>
      <strong>{playerName(row.seat, seats.find(s => s.number === row.seat)?.name)}</strong>
      <RoleIcon role={roleById(row.role ?? undefined)} size={32} />
      <span>{row.role ? <><RoleName id={row.role} fallback={row.role} />
        {row.perceivedRole && <>（认知为<RoleName id={row.perceivedRole} />）</>}
        {row.alignment && (row.alignment === 'good' ? ' · 善良' : ' · 邪恶')}</> : '身份已遮挡'}
      {row.drunk && ' · 醉酒'}{row.poisoned && ' · 中毒'}{!row.alive && (row.deadVoteAvailable ? ' · 已死亡' : ' · 已用死亡票')}</span>
    </li>)}</ul>;
}

function BookRecords({ book }: { book: NonNullable<Presentation['book']> }) {
  const labels = { redHerring: '干扰项', protection: '保护', master: '主人' };
  const numbers = (seats: number[]) => seats.map(seat => `${seat}号`).join('、');
  const conditions = (['drunk', 'poisoned'] as const).flatMap(kind => {
    const seats = book.players?.filter(row => row.role && row[kind]).map(row => row.seat);
    return seats?.length ? <li key={kind}>
      <strong>{kind === 'drunk' ? '醉酒' : '中毒'}</strong>
      <ArrowRight aria-hidden="true" size={16} /><span>{numbers(seats)}</span>
    </li> : [];
  });
  if (!conditions.length && !book.records?.length) return <p className="muted">暂无魔典记录</p>;
  return <ul className="live-book live-book--records">
    {book.records?.map(record => {
      const source = book.players?.find(row => row.seat === record.sourceSeat);
      if (!source?.role) return null;
      const role = record.kind === 'pair' ? source.perceivedRole ?? source.role : source.role;
      return <li key={record.kind + source.seat}>
        <strong>{source.seat}号 <RoleName id={role} fallback={role} />
          {record.kind !== 'pair' && <small>{record.kind === 'bluffs' ? '恶魔伪装' : labels[record.kind]}</small>}
        </strong>
        <ArrowRight aria-hidden="true" size={16} />
        {record.kind === 'bluffs'
          ? <span className="live-book__roles">{record.roles.map(id => <RoleName key={id} id={id} fallback={id} />)}</span>
          : <span>{numbers(record.kind === 'pair' ? record.targets : [record.targetSeat])}</span>}
      </li>;
    })}
    {conditions}
  </ul>;
}

type BookPage = 'identity' | 'records';

export function PrivacyScreen({ state, content, hide, onReturn }: {
  state: SimulationState; content: Presentation | null; hide(): void; onReturn(): void;
}) {
  const [holding, hold] = useState<BookPage>();
  const list = useRef<HTMLDivElement>(null);
  const dragY = useRef(0);
  const scroll = useRef({ identity: 0, records: 0 });
  const valid = content && content.sessionId === state.id && state.liveLocked && state.liveGrantId !== 'expired'
    && (!content.book || (!!content.book.id && state.liveGrantId === content.book.id));
  // 编辑副本沿用同一组按钮，记录页只能汇总副本自带的状态，不能因此暴露真实日志。
  const book = valid ? content.book : undefined;
  useLayoutEffect(() => {
    if (!valid) hold(undefined);
    else if (holding && list.current) list.current.scrollTop = scroll.current[holding];
  }, [holding, valid]);
  useEffect(() => {
    function clear() { hold(undefined); hide(); }
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [hide]);
  function holdButton(page: BookPage, label: string) {
    const release = () => hold(undefined);
    return <button className="button button--primary" type="button" ref={preventHoldMenu}
      onPointerDown={e => {
        if (e.button !== 0 || e.isPrimary === false) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragY.current = e.clientY;
        hold(page);
      }}
      onPointerMove={e => {
        if (holding !== page || !list.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        // 手机单指按住后直接拖动名单，松开即遮住；下次从同一位置续看。
        list.current.scrollTop += dragY.current - e.clientY;
        dragY.current = e.clientY;
      }}
      onPointerCancel={release} onLostPointerCapture={release} onPointerUp={release}
      onKeyDown={e => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(page); }
        if (holding === page && list.current && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          list.current.scrollTop += e.key === 'ArrowDown' ? 52 : -52;
        }
      }}
      onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') release(); }} onBlur={release}>
      <Fingerprint size={20} />{label}
    </button>;
  }
  const title = !valid || !holding ? '已遮屏' : !book ? '请查看' : holding === 'records' ? '魔典记录' : '玩家身份';
  return <div className="live-privacy live-handoff" data-book={!!book}>
    <Modal title={title} dismissible={false} onClose={hide}
      footer={<>
        {valid && holdButton('identity', book ? '按住看身份' : '按住查看')}
        {book && holdButton('records', '按住看记录')}
        <button className="button button--ghost" type="button" disabled={!!holding && !!valid}
          onClick={() => { hide(); onReturn(); }}>返回说书人</button>
      </>}>
      {valid && holding ? book ? <div className="live-book-page" ref={list}
        onScroll={e => { scroll.current[holding] = e.currentTarget.scrollTop; }}>
        {holding === 'records' ? <BookRecords book={book} /> : <RecipientContent content={content} />}
      </div> : <RecipientContent content={content} /> : <div className="live-curtain">
        <span>{valid ? <EyeOff size={40} strokeWidth={1.25} /> : <LockKeyhole size={40} strokeWidth={1.25} />}</span>
        <p>{book ? '按住查看，上下拖动翻阅，松开即隐藏。' : valid ? '按住下方按钮查看，松开即隐藏。' : '请将设备交还说书人。'}</p>
      </div>}
    </Modal>
  </div>;
}
