import { describe, expect, it } from 'vitest';
import { createGameEngine, journalEntriesFor, statusOf, type GameId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createOfficialRegistry } from '../src/registry.js';
import { table } from './huadeng-host.js';

const actor = { kind: 'storyteller' } as const;
async function nightTwo(nominee: number, answers: unknown[], protect = false) {
  const roles = ['zhifu', 'bingbi', 'dianxiaoer', 'daoshi', protect ? 'innkeeper' : 'chambermaid', 'assassin', 'imp'];
  const first = [protect ? [1, 2] : [5, 1], true, true, ['monk', 'soldier', 'chef'],
    ...(protect ? [] : [[1, 2], { type: 'wokeCount', count: 1 }])];
  const gateway = createStubDecisionGateway([...first, ...roles.map(() => 'inFavor'), ...answers], { autoConfirm: true });
  const engine = createGameEngine({ registry: createOfficialRegistry(), gateway,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'huadeng-seven' as GameId,
    script: { roles: [...roles, 'monk', 'soldier', 'chef'], minPlayers: 7, maxPlayers: 7 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await engine.dispatch({ type: 'enterDay', actor });
  await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 1 }, nominee });
  await engine.dispatch({ type: 'endDay', actor });
  await engine.dispatch({ type: 'enterNight', actor });
  const player = (seat: number) => engine.state.players.find(p => p.seat === seat)!;
  const own = (seat: number) => journalEntriesFor(engine.state.journal, { kind: 'player', seat });
  const info = (seat: number) => own(seat).flatMap(({ event }) => event.type === 'information.received' ? [event.actualMessage] : []);
  return { engine, player, own, info };
}

const clue = (seat: number) => ({ type: 'bingbiPlayer', player: { seat } });
const maid = [[1, 7], { type: 'wokeCount', count: 2 }];
it('中途成为店小二时当晚收信，来源中毒暂停，恢复后再启，换角结束', async () => {
  const h = table(['mayor','monk','imp','poisoner','slayer'], [[2,5]]);
  await h.context(4).changeRole(h.at(1),'dianxiaoer');
  const ctx = h.context(1);
  const plans = h.registry.get('dianxiaoer')!.hooks.onNightSchedule!(ctx);
  await plans![0]!.action(ctx);
  expect(h.info(1)).toContainEqual({type:'dianxiaoerGuests',players:[{seat:2},{seat:5}]});
  expect(statusOf(h.at(2)).drunk).toBe(true);
  await h.context(4).update(d => { d.effects.create({target:1,kind:'poisoned'}); });
  expect(statusOf(h.at(2)).drunk).toBe(false);
  const poison = ctx.effectsFor(ctx.self).find(e => e.kind === 'poisoned')!;
  await h.context(4).update(d => { d.effects.end(poison.id); });
  expect(statusOf(h.at(2)).drunk).toBe(true);
  await h.context(4).changeRole(h.at(1),'mayor');
  expect(statusOf(h.at(2)).drunk).toBe(false);
});

describe('华灯七人局', () => {
  it('白天处决秉笔，夜间道士换掉恶魔的攻击，知府只见镇民死亡', async () => {
    const h = await nightTwo(2, [[7], [1], [], clue(3), ...maid]);
    expect(h.info(3)).toContainEqual({ type: 'dianxiaoerGuests', players: [{ seat: 1 }, { seat: 5 }] });
    expect(h.info(2)).toContainEqual(clue(3));
    expect(h.info(1)).toContainEqual({ type: 'zhifuDeath', yes: false });
    expect(h.info(4)).not.toContainEqual(clue(3));
    expect(h.own(4).some(({ event }) => event.type === 'action.resolved')).toBe(false);
    expect(h.player(4).alive).toBe(false);
    expect(h.player(1).alive).toBe(true);
    expect(statusOf(h.player(7)).drunk).toBe(true);
    await h.engine.dispatch({ type: 'enterDay', actor });
    expect(statusOf(h.player(7)).drunk).toBe(false);
  });

  it('白天处决刺客，夜里恶魔杀秉笔，知府得是且秉笔得邪恶玩家', async () => {
    const h = await nightTwo(6, [[1], [2], clue(7), ...maid]);
    expect(h.info(2)).toContainEqual(clue(7));
    expect(h.info(1)).toContainEqual({ type: 'zhifuDeath', yes: true });
    expect(h.player(4).alive).toBe(true);
  });

  it('旅店老板保住道士时恶魔不醉，店小二死后醉酒仍保留', async () => {
    const h = await nightTwo(3, [[4, 2], [2], [7], [1], []], true);
    expect(h.player(4).alive).toBe(true);
    expect(h.player(1).alive).toBe(false);
    expect(statusOf(h.player(7)).drunk).toBe(false);
    expect(h.player(3).alive).toBe(false);
    expect(statusOf(h.player(1)).drunk).toBe(true);
  });
});
