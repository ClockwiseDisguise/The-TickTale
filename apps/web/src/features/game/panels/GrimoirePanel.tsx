import { useDeadlinePassed, type RoomTime } from '../roomTime';
import { useState } from 'react';
import type { DecisionDto } from '@ticktale/protocol';
import type { NightAction, RoomSnapshot } from '../model';
import { isStoryteller, remoteWriteBlocked } from '../model';
import type { SendCommand } from './types';
import type { BeginSelection } from '../selection/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';
import { ActionFrame } from '../night/ActionFrame';
import { useActionSubmission } from '../night/useActionDraft';
import { BookOpen } from 'lucide-react';
import { GameText } from '../text/GameText';

export function GrimoireControls({ snapshot, send, now }: { snapshot: RoomSnapshot; send: SendCommand; now: RoomTime }) {
  const display = snapshot.grimoire;
  const timedOut = useDeadlinePassed(now, display?.deadline);
  if (!display) return null;
  const host = isStoryteller(snapshot), blocked = remoteWriteBlocked(snapshot);
  const command = (type: 'grimoireOpen' | 'grimoireClose' | 'grimoireFinish' | 'grimoireWait') => send({ type, id: display.id });
  return <section className="game-section game-stack" aria-label="魔典展示">
    <h3>{host ? `${playerName(display.actorSeat, snapshot.seats.find(seat => seat.number === display.actorSeat)?.name)} · 魔典展示` : '查看魔典'}</h3>
    <p role="status">{display.state === 'awaiting' ? '等待说书人确认' : host ? '等待玩家查看完毕' : '说书人已准备好魔典'}</p>
    {!host && <button className="button button--primary" disabled={blocked || display.state === 'awaiting'} onClick={() => command(display.state === 'viewing' ? 'grimoireClose' : 'grimoireOpen')}>{display.state === 'viewing' ? '收起' : '查看魔典'}</button>}
    {display.id && <button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireFinish')}>{host ? '结束展示' : '查看完毕'}</button>}
    {host && display.id && <><p className="muted">{timedOut ? '等待已超时，请继续等待或结束展示。' : '玩家未看完前不会推进下一行动。'}</p><button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireWait')}>继续等待</button></>}
  </section>;
}

/** One decision-local draft, discarded when the approval card unmounts. */
export function GrimoirePreparation({ decision, snapshot, send, begin, action, now }: { decision: DecisionDto; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; action?: NightAction; now?: RoomTime }) {
  const form = decision.grimoire!;
  const current: NightAction = action ?? {id:decision.id,actorId:String(decision.actorSeat ?? ''),roleId:snapshot.roles.find(role=>role.id===decision.roleId)?.icon ?? '',mode:'M3',stage:'decision',status:'active',decision,targets:[],roleTargets:[],targetCount:0,roleCount:0,eligiblePlayers:[],eligibleRoles:[]};
  const [players, setPlayers] = useState(() => form.players.map(row => ({ ...row })));
  const reference = decision.reference;
  const hiddenTokens = reference && typeof reference === 'object' && !Array.isArray(reference)
    && Array.isArray(reference.hiddenTokenSeats) ? reference.hiddenTokenSeats : [];
  const maskedSeats = form.players.filter(row => hiddenTokens.includes(row.seat)).map(row => row.seat);
  const submission = useActionSubmission(current,snapshot);
  const blocked = submission.blocked || !decision.canAnswer;
  const validRoles = players.every(row => row.role !== null && form.roles.includes(row.role) &&
    (form.perceptionRoles?.[row.role] !== undefined ? row.perceivedRole !== null && form.perceptionRoles![row.role]!.includes(row.perceivedRole) : row.perceivedRole === null));
  const edit = (seat: number, patch: Partial<typeof players[number]>) => setPlayers(rows => rows.map(row => row.seat === seat ? { ...row, ...patch } : row));
  return <ActionFrame action={current} snapshot={snapshot} now={now} submitted={submission.submitted} contentMode={form.editable ? 'editor' : 'standard'}
    specialEffects={form.editable || maskedSeats.length ? <ul className="action-shell__effect-list">
      {form.editable && <li>本次查看能力受到干扰，可以修改展示内容。</li>}
      {!!maskedSeats.length && <li>玩家看不到{maskedSeats.map(seat => `${seat}号`).join('、')}的角色、认知角色和阵营。</li>}
    </ul> : undefined}
    footer={<button className="button button--primary" data-selection-submit disabled={blocked || (form.editable && !validRoles)} onClick={() => submission.submit(() => send({ type: 'answer', actionId: decision.id, answer: { confirmed: true, ...(form.editable ? { players } : {}) } }))}>确认行动</button>}>
    {form.editable ? <div className="game-stack">{players.map(row => <fieldset key={row.seat} className="game-section" disabled={blocked}><legend>{row.seat} 号</legend>
      {maskedSeats.includes(row.seat) ? <p>角色和阵营已遮挡</p> : <>
      <div className="information-tokens grimoire-role-choices">
        <RoleSelection snapshot={snapshot} begin={begin} eligible={form.roles} selected={row.role ? [row.role] : []} label={`${row.seat}号角色`} decisionId={decision.id} roleField="role" disabled={blocked || !form.editable}
          onCancel={() => edit(row.seat, { role: row.role, perceivedRole: row.perceivedRole })}
          onChange={ids => edit(row.seat, { role: ids[0] ?? '', perceivedRole: form.perceptionRoles?.[ids[0] ?? ''] ? form.perceptionRoles[ids[0] ?? '']![0] ?? null : null })} />
        {row.role !== null && form.perceptionRoles?.[row.role] !== undefined && <RoleSelection snapshot={snapshot} begin={begin} eligible={form.perceptionRoles?.[row.role] ?? []} selected={row.perceivedRole ? [row.perceivedRole] : []} label={`${row.seat}号认知角色`} decisionId={decision.id} roleField="perceivedRole" disabled={blocked || !form.editable}
          onCancel={() => edit(row.seat, { perceivedRole: row.perceivedRole })}
          onChange={ids => edit(row.seat, { perceivedRole: ids[0] ?? null })} />}
      </div>
      <label className="field"><span>阵营</span><select aria-label={`${row.seat}号阵营`} value={row.alignment ?? ''} onChange={event => edit(row.seat, { alignment: event.target.value as 'good' | 'evil' })}><option value="good">善良</option><option value="evil">邪恶</option></select></label>
      </>}
      <div className="button-row">{(['alive', 'drunk', 'poisoned', 'deadVoteAvailable'] as const).map(key => <label key={key}><input type="checkbox" aria-label={`${row.seat}号${{alive:'存活',drunk:'醉酒',poisoned:'中毒',deadVoteAvailable:'死亡票可用'}[key]}`} checked={row[key]} onChange={event => edit(row.seat, { [key]: event.target.checked })}/>{{alive:'存活',drunk:'醉酒',poisoned:'中毒',deadVoteAvailable:'死亡票可用'}[key]}</label>)}</div>
    </fieldset>)}</div> : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><BookOpen size={22} /></span><p><GameText text={`将向 ${playerName(decision.actorSeat ?? 0,snapshot.seats.find(seat=>seat.number===decision.actorSeat)?.name)} 展示魔典`} seats={snapshot.seats} /></p></div>}
  </ActionFrame>;
}

/** Reuses seat rendering, without ever changing viewer identity or write authority. */
export function grimoireTable(snapshot: RoomSnapshot): RoomSnapshot {
  const rows = snapshot.network.connection === 'connected' ? snapshot.grimoire?.players : undefined;
  if (!rows || snapshot.grimoire?.state !== 'viewing') return snapshot;
  return { ...snapshot, seats: snapshot.seats.map(seat => {
    const row = rows.find(player => player.seat === seat.number);
    return row ? { ...seat, alive: row.alive, revealedRole: row.role === null ? undefined : snapshot.roles.find(role => role.id === row.role)?.icon ?? row.role,
      perceivedReveal: row.role !== null && row.perceivedRole ? snapshot.roles.find(role => role.id === row.perceivedRole)?.icon ?? row.perceivedRole : undefined,
      revealedFaction: row.role === null ? undefined : row.alignment ?? undefined, deadVoteUsed: !row.alive && row.deadVoteAvailable === false } : seat;
  }) };
}
