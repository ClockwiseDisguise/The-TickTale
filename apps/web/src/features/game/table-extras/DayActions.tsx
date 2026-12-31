import { isTableClaim, type TableClaimKind } from '@ticktale/core';
import { tableHistory } from './history';
import { Check } from 'lucide-react';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { DayForm, dayFormKey, useDayField, type DayRecording } from '../day/DayForm';
import type { DeclarationClaim } from '../day/declarations';
import { remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot, type Seat } from '../model';
import { ChoiceResultCard } from '../night/NightInformation';
import { PlayerSelection } from '../selection/SelectionChoices';
import type { BeginSelection } from '../selection/types';

const actions = {
  beggar: { label: '赠送投票标记', prompt: '将自己的投票标记送给乞丐。对方会得知你的阵营。' },
  gangster: { label: '选择击杀目标', prompt: '选择一名存活邻座作为击杀目标，另一名存活邻座将决定是否同意。' },
  jiaohuazi: { label: '发起乞讨', prompt: '选择另一名玩家向其乞讨。' },
  cacklejack: { label: '指定免除对象', prompt: '今晚，这名玩家不会因笑匠的能力改变角色。' },
  matron: { label: '安排换座', prompt: '发起换座，随后逐组选定互换座位的两名玩家。' },
  duchess: { label: '拜访公爵夫人', prompt: '若今天恰有三名访客，今晚每人都会得知其中的邪恶人数，有一人会收到错误数字。' },
  doomsayer: { label: '呼唤末日', prompt: '至少四人存活时，呼唤末日会让一名与你同阵营的玩家死亡。' },
};

export type TableDayAction = TableClaimKind;
export const isTableAction = isTableClaim;
export function tableDeclaration(claim: DeclarationClaim) {
  return claim.type === 'custom' && isTableAction(claim.tag) ? claim.tag : undefined;
}

function targets(snapshot: RoomSnapshot, actor: Seat, kind: TableDayAction) {
  const players = snapshot.seats.filter(seat => seat.playerId);
  switch (kind) {
    case 'beggar': return players.filter(seat => seat.alive && seat.publicRole === 'beggar');
    case 'gangster': {
      // 当前列表已经按顺时针排列，邻座可能是另一名旅行者。
      const living = players.filter(seat => seat.alive);
      const index = living.indexOf(actor);
      if (living.length < 3 || index < 0) return [];
      return [living[(index + living.length - 1) % living.length]!, living[(index + 1) % living.length]!];
    }
    case 'jiaohuazi': return players.filter(seat => seat.id !== actor.id);
    case 'cacklejack': return players;
    default: return;
  }
}

export function tableDayActions(snapshot: RoomSnapshot, actor: Seat, owned: Set<string>): TableDayAction[] {
  const table = snapshot.extras;
  if (!table || snapshot.phase !== 'day' || !['chat', 'nominations', 'debate'].includes(snapshot.dayStage)) return [];
  const result: TableDayAction[] = [];
  if (!actor.alive && !actor.deadVoteUsed && targets(snapshot, actor, 'beggar')?.length) result.push('beggar');
  for (const kind of ['gangster', 'jiaohuazi', 'cacklejack', 'matron'] as const) {
    if (actor.alive && owned.has(kind) && targets(snapshot, actor, kind)?.length !== 0) result.push(kind);
  }
  if (table.fabled.includes('duchess')) result.push('duchess');
  if (table.fabled.includes('doomsayer') && actor.alive && snapshot.seats.filter(seat => seat.playerId && seat.alive).length >= 4) {
    result.push('doomsayer');
  }
  const tableLog = tableHistory(snapshot.journal);
  return result.filter(kind => !snapshot.usedDeclarationsToday?.includes(kind) && !snapshot.journal.some(({ event, day, seq }) => tableLog.currentSeat(actor.number, seq) &&
    (kind === 'doomsayer' || day === snapshot.round) && event.type === 'public.claim' && event.seat === actor.number
      && event.claim.type === 'custom' && event.claim.tag === kind));
}

export function TableDayCard({ snapshot, kind, begin, send, recording }: {
  snapshot: RoomSnapshot; kind: TableDayAction; begin: BeginSelection;
  send(command: DayClaimCommand): boolean; recording?: DayRecording;
}) {
  const [id, choose] = useDayField(dayFormKey(snapshot, kind), '');
  const actor = snapshot.seats.find(item => item.id === snapshot.selfSeatId);
  if (!actor) return null;
  const choices = targets(snapshot, actor, kind);
  const target = choices?.find(item => item.id === id);
  const disabled = !!recording?.busy || remoteWriteBlocked(snapshot) || snapshot.paused
    || !!snapshot.pendingDeclaration || !!snapshot.pendingDeclarationReview;
  const { label, prompt } = actions[kind];
  function submit() {
    if (disabled || (choices && !target)) return;
    send({ type: 'customClaim', key: kind, intentId: crypto.randomUUID(), ...(target ? { text: String(target.number) } : {}) });
  }
  return <DayForm role={kind} recording={recording} timing={kind === 'doomsayer' ? '每局一次' : '每个白天一次'}
    prompt={prompt} footer={<button type="button" className="button button--primary button--wide" data-selection-submit
      disabled={disabled || (!!choices && !target)} onClick={submit}><Check size={16} />{label}</button>}>
    {choices ? <PlayerSelection snapshot={snapshot} begin={begin} label={label} eligible={choices.map(item => item.id)}
      selected={target ? [target.id] : []} disabled={disabled} onChange={([next]) => choose(next ?? '')} />
      : <ChoiceResultCard seats={snapshot.seats} roleIds={[kind]} playerIds={[]} label={label} />}
  </DayForm>;
}

export function TableClaim({ kind, text, seats }: { kind: TableDayAction; text?: string; seats: Seat[] }) {
  const target = seats.find(item => item.number === Number(text));
  return <>
    <p className="public-declaration__text">{roomRoleById(kind)?.name} · {actions[kind].label}</p>
    {target && <ChoiceResultCard label="选择的玩家" playerIds={[target.id]} roleIds={[]} seats={seats} />}
  </>;
}
