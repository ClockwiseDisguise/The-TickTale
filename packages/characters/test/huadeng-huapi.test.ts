import { describe, expect, it } from 'vitest';
import { createGameEngine, isAliveForRules, projectGameView, UNLIMITED_VOTES, type GameId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createOfficialRegistry } from '../src/registry.js';
import { table } from './huadeng-host.js';

const actor = { kind: 'storyteller' } as const;
async function start(roles: string[], answers: unknown[]) {
  const bluffs = ['chef', 'monk', 'washerwoman'];
  const gateway = createStubDecisionGateway([true, true, bluffs, ...answers], { autoConfirm: true });
  const engine = createGameEngine({ registry: createOfficialRegistry(), gateway,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'huapi' as GameId,
    script: { roles: [...roles, ...bluffs], minPlayers: roles.length, maxPlayers: roles.length },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  return engine;
}

describe('画皮', () => {
  it('半兽人和后入场痢蛭的候选仍包含秘密死者，前者可令其复活', async () => {
    const h = table(['huapi','slayer','lycanthrope','monk','imp'], [[2],[4],[2]], 1);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(3);
    expect(h.at(2).alive).toBe(true);
    const l = table(['huapi','slayer','lleech','monk','saint'], [[2],[2],[4]], 1);
    await l.act(1);
    l.state.dayNumber++;
    await l.act(3);
    expect(l.at(3).alive).toBe(true);
    expect(l.context(3).state.lleech).toMatchObject({target:2});
  });

  it('受害者模拟夜醒、照常提名和投票，恶魔再次攻击后复活，画皮当晚再次选人', async () => {
    const roles = ['huapi', 'courtier', 'soldier', 'slayer', 'fool', 'mayor', 'imp'];
    const hands = roles.map((_, i) => i === 1 ? 'inFavor' : { votes: 0 });
    const engine = await start(roles, [[2], 'imp', ...hands, ...hands, [2], [3]]);
    const { state } = engine;
    await engine.dispatch({ type: 'enterDay', actor });
    expect(state.players[1]).toMatchObject({ alive: false, votes: UNLIMITED_VOTES });
    expect(state.players[6]!.status.effects).toHaveLength(0);
    expect(projectGameView(state, actor).players[1]!.alive).toBe(false);
    for (const seat of [1, 2, 7]) {
      const view = projectGameView(state, { kind: 'player', seat });
      expect(view.players[1]).toEqual({ seat: 2, alive: true });
      expect(view.journal.some(({ event }) => ['life.changed', 'life.announced', 'death.resolved'].includes(event.type))).toBe(false);
    }
    expect(state.journal.entries.some(({ actorSeat, event }) => actorSeat === 2 && event.type === 'action.started'
      && event.mode === 'simulated')).toBe(true);
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 2 }, nominee: 3 });
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 2 });
    expect(state.dayState.nominations.map(n => n.votes)).toEqual([1, 1]);
    expect(state.players[1]!.votes).toBe(UNLIMITED_VOTES);
    await engine.dispatch({ type: 'endDay', actor });
    await engine.dispatch({ type: 'enterNight', actor });
    expect(state.players[1]!.alive).toBe(true);
    expect(state.players[2]!.alive).toBe(false);
    expect(isAliveForRules(state.players[2]!)).toBe(true);
    await engine.dispatch({ type: 'enterDay', actor });
    expect(state.journal.entries.some(({ event }) => event.type === 'life.announced')).toBe(false);
  });

  it('首击被弄臣挡住时仍能拦截下一次死亡，并保留已消耗的免死次数', async () => {
    const h = table(['huapi', 'fool', 'soldier', 'imp'], [[2]], 1);
    await h.act(1);
    expect(h.at(2).alive).toBe(true);
    const next = await h.context(4).kill(h.at(2));
    expect(next.preventedBy.map(p => p.plugin)).toEqual(['huapi']);
    expect(h.at(2).alive).toBe(true);
    expect((await h.context(4).kill(h.at(2))).actuallyDied).toHaveLength(1);
  });

  it('秘密死亡不触发守鸦人死亡题，镇长转嫁也不会隐藏替死者', async () => {
    const secret = table(['huapi', 'ravenkeeper', 'slayer', 'imp'], [[2]], 1);
    await secret.act(1);
    expect(secret.info(2)).toEqual([]);
    expect(secret.at(2).alive).toBe(false);
    const redirected = table(['huapi', 'mayor', 'soldier', 'imp'], [[2], [3]], 1);
    await redirected.act(1);
    expect(redirected.at(2).alive).toBe(true);
    expect(isAliveForRules(redirected.at(3))).toBe(false);
  });

  it('秘密死亡的艺术家仍可私访并获得模拟答复', async () => {
    const question = '小恶魔在场吗？';
    const reference = { type: 'artistAnswer', question, answer: 'yes' };
    const message = { ...reference, answer: 'no' };
    const engine = await start(['huapi', 'artist', 'soldier', 'slayer', 'fool', 'mayor', 'imp'], [[2], { reference, message }]);
    await engine.dispatch({ type: 'enterDay', actor });
    await engine.dispatch({ type: 'privateVisit', actor: { kind: 'player', seat: 2 }, request: { type: 'artist', question }, intentId: 'artist' });
    const view = projectGameView(engine.state, { kind: 'player', seat: 2 });
    expect(view.journal.some(({ event }) => event.type === 'information.received'
      && event.actualMessage.type === 'artistAnswer' && event.actualMessage.answer === 'no')).toBe(true);
  });

  it('秘密死亡的猎手开枪无效，处决令他复活，画皮当晚重获能力且猎手不能再开枪', async () => {
    const roles = ['huapi', 'slayer', 'soldier', 'ravenkeeper', 'fool', 'mayor', 'imp'];
    const engine = await start(roles, [[2], ...roles.map(() => 'inFavor'), [3], [5]]);
    const player = { kind: 'player' as const, seat: 2 };
    const shoot = (intentId: string) => engine.dispatch({ type: 'publicClaim', actor: player,
      claim: { type: 'slayer', target: 7, intentId }, intentId });
    await engine.dispatch({ type: 'enterDay', actor });
    await shoot('first');
    expect(engine.state.players[6]!.alive).toBe(true);
    await engine.dispatch({ type: 'nominate', actor: player, nominee: 2 });
    await engine.dispatch({ type: 'endDay', actor });
    expect(engine.state.players[1]!.alive).toBe(true);
    await engine.dispatch({ type: 'enterNight', actor });
    expect(engine.state.players[2]!.alive).toBe(false);
    expect(engine.state.journal.entries.filter(({ event }) => event.type === 'choice.made' && event.chooserSeat === 1)).toHaveLength(2);
    await engine.dispatch({ type: 'enterDay', actor });
    await shoot('later');
    expect(engine.state.players[6]!.alive).toBe(true);
  });

  it('已用限次的秘密死者复活时不恢复能力，旁人的能力把他视为存活', async () => {
    const h = table(['huapi', 'fool', 'soldier', 'imp'], [[2]], 1);
    await h.context(4).kill(h.at(2)); // 耗掉弄臣免死
    await h.act(1);
    expect(h.context(3).players[1]).toMatchObject({ actualAlive: false, alive: true });
    expect(h.context(3).history.deaths).toEqual([]);
    expect((await h.context(4).kill(h.at(2))).preventedBy.map(p => p.plugin)).toEqual(['huapi']);
    expect(h.at(2).alive).toBe(true);
    expect((await h.context(4).kill(h.at(2))).actuallyDied).toHaveLength(1);
  });

  it('穿透攻击不能复活目标，也不重新授予选择', async () => {
    const h = table(['huapi', 'soldier', 'slayer', 'imp'], [[2]], 1);
    await h.act(1);
    const next = await h.context(4).kill(h.at(2), { tags: ['pierce'] });
    expect(next.preventedBy).toHaveLength(0);
    expect(h.at(2)).toMatchObject({ alive: false, votes: 1 });
    expect(isAliveForRules(h.at(2))).toBe(false);
    expect(h.state.journal.entries.filter(({ event }) => event.type === 'life.changed')).toHaveLength(1);
    await h.act(1); // 无额外答案，误发问题会直接失败
  });

  it('最后一名恶魔秘密死亡时立即善良胜，无红唇女郎接替', async () => {
    const engine = await start(['huapi', 'scarlet-woman', 'soldier', 'slayer', 'fool', 'mayor', 'flowergirl', 'towncrier', 'virgin', 'imp'], [[10]]);
    expect(engine.state.players[1]!.role).toBe('scarlet-woman');
    expect(engine.state.verdict).toEqual({ winner: 'good', reason: 'all-demons-dead' });
  });
});
