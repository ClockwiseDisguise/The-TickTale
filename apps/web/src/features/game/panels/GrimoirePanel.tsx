import { useState } from 'react';
import type { DecisionDto } from '@ticktale/protocol';
import type { RoomSnapshot } from '../model';
import { isStoryteller, remoteWriteBlocked } from '../model';
import type { SendCommand } from './types';
import type { BeginSelection } from '../selection/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';

export function GrimoireControls({ snapshot, send, now }: { snapshot: RoomSnapshot; send: SendCommand; now: number }) {
  const display = snapshot.grimoire;
  if (!display) return null;
  const host = isStoryteller(snapshot), blocked = remoteWriteBlocked(snapshot);
  const command = (type: 'grimoireOpen' | 'grimoireClose' | 'grimoireFinish' | 'grimoireWait') => send({ type, id: display.id });
  return <section className="game-section game-stack" aria-label="魔典展示">
    <h3>{host ? `${playerName(display.actorSeat, snapshot.seats.find(seat => seat.number === display.actorSeat)?.name)} · 魔典展示` : '查看魔典'}</h3>
    <p role="status">{display.state === 'awaiting' ? '等待说书人确认' : host ? '等待玩家查看完毕' : '说书人已准备好魔典'}</p>
    {!host && <button className="button button--primary" disabled={blocked || display.state === 'awaiting'} onClick={() => command(display.state === 'viewing' ? 'grimoireClose' : 'grimoireOpen')}>{display.state === 'viewing' ? '收起' : '查看魔典'}</button>}
    {display.id && <button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireFinish')}>{host ? '结束展示' : '查看完毕'}</button>}
    {host && display.id && <><p className="muted">{display.deadline !== undefined && now >= display.deadline ? '等待已超时，请继续等待或结束展示。' : '玩家未看完前不会推进下一行动。'}</p><button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireWait')}>继续等待</button></>}
  </section>;
}

/** One decision-local draft, discarded when the approval card unmounts. */
export function GrimoirePreparation({ decision, snapshot, send, begin }: { decision: DecisionDto; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection }) {
  const form = decision.grimoire!;
  const [players, setPlayers] = useState(() => form.players.map(row => ({ ...row })));
  const blocked = remoteWriteBlocked(snapshot) || !decision.canAnswer;
  const validRoles = players.every(row => form.roles.includes(row.role) &&
    (row.role === 'drunk' ? row.perceivedRole !== null && form.perceivedRoles.includes(row.perceivedRole) : row.perceivedRole === null));
  const edit = (seat: number, patch: Partial<typeof players[number]>) => setPlayers(rows => rows.map(row => row.seat === seat ? { ...row, ...patch } : row));
  return <section className="action-card game-stack"><h3>{decision.prompt}</h3>
    <p>{form.editable ? '该玩家处于醉酒或中毒状态，可修改本次展示的魔典内容，确认后生效。' : '将展示当前真实魔典，查看期间自动保持同步。'}</p>
    <div className="game-stack">{players.map(row => <fieldset key={row.seat} className="game-section" disabled={blocked || !form.editable}><legend>{row.seat} 号</legend>
      <div className="information-tokens grimoire-role-choices">
        <RoleSelection snapshot={snapshot} begin={begin} eligible={form.roles} selected={row.role ? [row.role] : []} label={`${row.seat}号角色`} decisionId={decision.id} roleField="role" disabled={blocked || !form.editable}
          onCancel={() => edit(row.seat, { role: row.role, perceivedRole: row.perceivedRole })}
          onChange={ids => edit(row.seat, { role: ids[0] ?? '', perceivedRole: ids[0] === 'drunk' ? row.perceivedRole ?? form.perceivedRoles[0] ?? null : null })} />
        {row.role === 'drunk' && <RoleSelection snapshot={snapshot} begin={begin} eligible={form.perceivedRoles} selected={row.perceivedRole ? [row.perceivedRole] : []} label={`${row.seat}号酒鬼认知角色`} decisionId={decision.id} roleField="perceivedRole" disabled={blocked || !form.editable}
          onCancel={() => edit(row.seat, { perceivedRole: row.perceivedRole })}
          onChange={ids => edit(row.seat, { perceivedRole: ids[0] ?? null })} />}
      </div>
      <label className="field"><span>阵营</span><select aria-label={`${row.seat}号阵营`} value={row.alignment} onChange={event => edit(row.seat, { alignment: event.target.value as 'good' | 'evil' })}><option value="good">善良</option><option value="evil">邪恶</option></select></label>
      <div className="button-row">{(['alive', 'drunk', 'poisoned', 'deadVoteAvailable'] as const).map(key => <label key={key}><input type="checkbox" aria-label={`${row.seat}号${{alive:'存活',drunk:'醉酒',poisoned:'中毒',deadVoteAvailable:'死亡票可用'}[key]}`} checked={row[key]} onChange={event => edit(row.seat, { [key]: event.target.checked })}/>{{alive:'存活',drunk:'醉酒',poisoned:'中毒',deadVoteAvailable:'死亡票可用'}[key]}</label>)}</div>
    </fieldset>)}</div>
    <button className="button button--primary" data-selection-submit disabled={blocked || (form.editable && !validRoles)} onClick={() => send({ type: 'answer', actionId: decision.id, answer: { confirmed: true, ...(form.editable ? { players } : {}) } })}>确认展示</button>
  </section>;
}

/** Reuses seat rendering, without ever changing viewer identity or write authority. */
export function grimoireTable(snapshot: RoomSnapshot): RoomSnapshot {
  const rows = snapshot.network.connection === 'connected' ? snapshot.grimoire?.players : undefined;
  if (!rows || snapshot.grimoire?.state !== 'viewing') return snapshot;
  return { ...snapshot, seats: snapshot.seats.map(seat => {
    const row = rows.find(player => player.seat === seat.number);
    return row ? { ...seat, alive: row.alive, revealedRole: snapshot.roles.find(role => role.id === row.role)?.icon ?? row.role,
      perceivedReveal: row.perceivedRole ? snapshot.roles.find(role => role.id === row.perceivedRole)?.icon ?? row.perceivedRole : undefined,
      revealedFaction: row.alignment, deadVoteUsed: !row.alive && row.deadVoteAvailable === false } : seat;
  }) };
}
