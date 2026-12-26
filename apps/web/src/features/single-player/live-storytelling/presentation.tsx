import { actionCardSchema, grimoireSchema, type SimulationState } from '@ticktale/protocol';
import { useEffect, useState } from 'react';
import { EyeOff, Fingerprint, LockKeyhole } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { InformationContent } from '../../game/night/NightInformation';
import { informationContent, renderInformation } from '../../game/journal/journalRendering';
import type { NightInformation } from '../../game/night/types';
import type { Seat } from '../../game/model';
import { playerName } from '../../game/text/playerName';
import { RoleName } from '../../game/text/GameText';
import { roleById } from '../../../shared/roles/catalog';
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
      <span>{row.role && <><RoleName id={row.role} fallback={row.role} />
        {row.perceivedRole && <>（认知为<RoleName id={row.perceivedRole} />）</>}
        {row.alignment && (row.alignment === 'good' ? ' · 善良' : ' · 邪恶')}</>}
      {row.drunk && ' · 醉酒'}{row.poisoned && ' · 中毒'}{!row.alive && (row.deadVoteAvailable ? ' · 已死亡' : ' · 已用死亡票')}</span>
    </li>)}</ul>;
}

export function PrivacyScreen({ state, content, hide, onReturn }: {
  state: SimulationState; content: Presentation | null; hide(): void; onReturn(): void;
}) {
  const [holding, hold] = useState(false);
  const valid = content && content.sessionId === state.id && state.liveLocked && state.liveGrantId !== 'expired'
    && (!content.book || state.liveGrantId === content.book.id);
  useEffect(() => {
    function clear() { hold(false); hide(); }
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [hide]);
  return <div className="live-privacy live-handoff">
    <Modal title={valid && holding ? '请查看' : '已遮屏'} dismissible={false} onClose={hide}
      footer={<>
        {valid && <button className="button button--primary" type="button" ref={preventHoldMenu}
          onPointerDown={e => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); hold(true); } }}
          onPointerCancel={() => hold(false)} onLostPointerCapture={() => hold(false)} onPointerUp={() => hold(false)}
          onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(true); } }}
          onKeyUp={() => hold(false)} onBlur={() => hold(false)}><Fingerprint size={20} />按住查看</button>}
        <button className="button button--ghost" type="button" disabled={holding}
          onClick={() => { hide(); onReturn(); }}>返回说书人</button>
      </>}>
      {valid && holding ? <RecipientContent content={content} /> : <div className="live-curtain">
        <span>{valid ? <EyeOff size={40} strokeWidth={1.25} /> : <LockKeyhole size={40} strokeWidth={1.25} />}</span>
        <p>{valid ? '按住下方按钮查看，松开即隐藏。' : '请将设备交还说书人。'}</p>
      </div>}
    </Modal>
  </div>;
}
