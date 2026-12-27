import { abilityPresent, type CharacterRegistry, type GameState, type GrimoireSeat } from '@ticktale/core';

export type GrimoireRecord =
  | { kind: 'pair'; sourceSeat: number; targets: [number, number] }
  | { kind: 'redHerring' | 'protection' | 'master'; sourceSeat: number; targetSeat: number }
  | { kind: 'bluffs'; sourceSeat: number; roles: string[] };

/** 疯子、告密者等也能发出 demonBluffs。只认系统为恶魔开立的行动及其实际送达回执。 */
export function demonBluffs(state: GameState, players: readonly GrimoireSeat[], registry: CharacterRegistry) {
  const deliveries = new Map<string, number>();
  const rows: GrimoireRecord[] = [];
  for (const { actionId, actorSeat, event } of state.journal.entries) {
    if (!actionId) continue;
    if (event.type === 'action.started' && event.system && event.abilityKey === 'bluffs' && actorSeat) {
      deliveries.set(actionId, actorSeat);
    }
    if (event.type !== 'information.received' || event.channel !== 'setup' || event.actualMessage.type !== 'demonBluffs'
      || deliveries.get(actionId) !== event.recipientSeat) continue;
    const source = players.find(row => row.seat === event.recipientSeat);
    if (source?.role && registry.get(source.role)?.team === 'demon') {
      rows.push({ kind: 'bluffs', sourceSeat: source.seat, roles: [...event.actualMessage.bluffs] });
    }
  }
  return rows;
}

/** 从当前工作日志投影，绝不转发整条回执、裁决或参考答案。醉毒直接读展示座位的当前状态。 */
export function grimoireRecords(state: GameState, players: readonly GrimoireSeat[], registry: CharacterRegistry, showBluffs: boolean) {
  const visible = new Map(players.filter(row => row.role !== null).map(row => [row.seat, row]));
  const records = new Map<string, GrimoireRecord>();
  const redirected = new Map<string, number>();
  for (const { event, actorSeat, actionId } of state.journal.entries) {
    if (event.type === 'identity.changed') {
      for (const [key, row] of records) if (row.sourceSeat === event.seat) records.delete(key);
    } else if (event.type === 'information.received' && event.channel === 'ability' && event.actualMessage.type === 'twoPlayersOneRole') {
      const source = visible.get(event.recipientSeat);
      const [first, second] = event.actualMessage.players;
      if (source && event.displayRole === (source.perceivedRole ?? source.role) && visible.has(first.seat) && visible.has(second.seat)) {
        records.set('pair:' + source.seat, { kind: 'pair', sourceSeat: source.seat, targets: [first.seat, second.seat] });
      }
    } else if (event.type === 'setup.applied' && event.rule === 'redHerring' && actorSeat && event.targetSeat
      && visible.get(actorSeat)?.role === event.role && visible.has(event.targetSeat)) {
      records.set('redHerring:' + actorSeat, { kind: 'redHerring', sourceSeat: actorSeat, targetSeat: event.targetSeat });
    } else if (event.type === 'rule.applied' && event.redirect && actionId && event.targetSeat) {
      redirected.set(actionId, event.targetSeat);
    } else if (event.type === 'privateState.changed') {
      const key = event.key + ':' + event.ownerSeat;
      records.delete(key);
      const owner = visible.get(event.ownerSeat);
      const actor = state.players.find(player => player.seat === event.ownerSeat);
      if (event.state !== 'active' || !actor || !abilityPresent(state, registry, actor)
        || owner?.role !== event.role || owner.drunk || owner.poisoned) continue;
      // 管家保留原选主人；保护跟随转移后的实际目标。
      const targetSeat = event.key === 'master' && actionId ? redirected.get(actionId) ?? event.targetSeat : event.targetSeat;
      if (visible.has(targetSeat)) records.set(key, { kind: event.key, sourceSeat: event.ownerSeat, targetSeat });
    }
  }
  return [...records.values(), ...(showBluffs ? demonBluffs(state, players, registry) : [])];
}
