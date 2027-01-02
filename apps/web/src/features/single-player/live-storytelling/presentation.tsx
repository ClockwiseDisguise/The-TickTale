import { useCopy } from '../../../shared/i18n';
import { EyeOff } from 'lucide-react';
import { actionCardSchema, grimoireSchema, type SimulationState } from '@ticktale/protocol';
import type { GameInformation } from '@ticktale/core';
import { useLayoutEffect } from 'react';
import { LockKeyhole } from 'lucide-react';
import { GrimoireViewer } from '../../grimoire/GrimoireViewer';
import { canViewBook } from '../../grimoire/grimoireEntries';
import { Modal } from '../../../shared/ui/Modal';
import { HeldInformation } from './HeldInformation';
import { informationContent, renderInformation } from '../../game/journal/journalRendering';
import type { NightInformation } from '../../game/night/types';
import type { Seat } from '../../game/model';
import { playerName } from '../../game/text/playerName';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { tableSeats } from '../../game/adapter/tableSeats';
import type { GameDto } from '@ticktale/protocol';
import { messageKey } from '../../game/actions/storytellerTimeline';

export type Presentation = {
  sessionId: string; seat: number; seats: Seat[]; info?: NightInformation; messageKey?: string; book?: GameDto['grimoire']; night?: number;
  /** 本席实收的原消息。保留回看摘要中没有的原问题、分条内容和触发方式。 */
  message?: GameInformation;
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
  const table = tableSeats(state.snapshot.room);
  const seats: Seat[] = table.order.flatMap(number => {
    const member = state.snapshot.room.members.find(m => m.seat === number);
    return member ? [{
      id: table.id(number), number, name: member.displayName, avatar: member.avatar ?? undefined,
      alive: true, online: true, deadVoteUsed: false,
    }] : [];
  });
  const name = (n: number) => playerName(n, seats.find(s => s.number === n)?.name);
  const base = { sessionId: state.id, seats, seat };
  const entries: Presentation[] = [];
  if ('grimoire' in result && result.grimoire) {
    const book = grimoireSchema.parse(result.grimoire);
    if (canViewBook(book, seat)) entries.push({ ...base, book, night: (state.snapshot.game?.dayNumber ?? 0) + 1 });
  }
  for (const card of actionCardSchema.array().parse('actionCards' in result ? result.actionCards : [])) {
    if (card.viewer !== 'player' || card.stage !== 'delivered' || card.content.type !== 'information'
      || (card.actorSeat !== undefined && card.actorSeat !== seat)) continue;
    const message = card.content.message;
    const info = informationContent(message, {
      id: card.cardId, eventId: card.eventId, channel: 'ability', messageType: message.type, phaseKey: card.phaseKey,
      round: Number(card.phaseKey.slice(1)),
      sourceRoleId: message.type === 'abilityState' || message.type === 'roleInPlay' ? card.displayRoleId ?? '' : '',
      sourceLabel: '收到的信息', playerIds: [],
      text: renderInformation(message, name),
    });
    entries.push({ ...base, info, message, messageKey: messageKey(message) });
  }
  if ('identity' in result && result.identity && typeof result.identity === 'object'
    && 'role' in result.identity && typeof result.identity.role === 'string'
    && 'alignment' in result.identity && (result.identity.alignment === 'evil' || result.identity.alignment === 'good')) {
    const id = roomRoleById(result.identity.role);
    if (id) entries.unshift({ ...base, message: { type: 'identity', role: id.id, alignment: result.identity.alignment }, info: {
      id: 'current-identity', channel: 'setup', messageType: 'identity', round: 0,
      sourceRoleId: id.id, roleId: id.id, alignment: result.identity.alignment, playerIds: [], text: '当前身份 · ' + id.name,
    } });
  }
  return entries;
}

export function RecipientContent({ content, showAbility }: { content: Presentation; showAbility?: boolean }) {
  const { info, message, seats } = content;
  return info && message ? <HeldInformation info={info} message={message} seats={seats}
    showAbility={showAbility && info.id === 'current-identity'} /> : null;
}

export function PrivacyScreen({ state, content, hide, onReturn }: {
  state: SimulationState; content: Presentation | null; hide(): void; onReturn(): void;
}) {
  const { t } = useCopy();
  const book = state.liveLocked && state.liveGrantId !== 'expired' && content && content.sessionId === state.id
    && !content.info && canViewBook(content.book, content.seat) && state.liveGrantId === content.book.id ? content.book : undefined;
  useLayoutEffect(() => {
    // 过期或错席的内容直接撤掉，避免授权变化后重新浮现。
    if (content && !book) hide();
  }, [book, content, hide]);
  if (book && content) {
    return <GrimoireViewer handoff key={book.id} book={book} night={content.night ?? 1}
      names={content.seats.map(({ number, name }) => ({ number, name }))} onFinish={hide} />;
  }
  return <div className="live-privacy live-handoff">
    <Modal title={t('已遮屏')} dismissible={false} onClose={hide}
      footer={<button className="button button--primary" type="button" onClick={() => { hide(); onReturn(); }}>返回说书人</button>}>
      <div className="live-curtain">
          <span>{state.liveGrantId === 'pass' ? <EyeOff size={40} strokeWidth={1.25} /> : <LockKeyhole size={40} strokeWidth={1.25} />}</span>
        <p>请将设备交还说书人。</p>
      </div>
    </Modal>
  </div>;
}
