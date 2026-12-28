import { expect, it } from 'vitest';
import { disclosedJournal, STORYTELLER_SEAT } from '@ticktale/core';
import { atheist } from '../src/atheist/index.js';
import { usableAbilities, unavailableAbilities } from '../src/atheist/abilities.js';
import { officialCharacters } from '../src/registry.js';
import { grantedRolesFixture, idle, st } from './granted-roles-fixture.js';

const evil = officialCharacters.filter(role => role.team === 'demon' || role.team === 'minion');
const seats = ['atheist', 'driver', 'villager', 'other', 'local', 'sixth', 'seventh'];

async function start(choices: (string[] | 'keep')[], target = 3, vote = false) {
  const setup = [...evil, idle('local'), idle('sixth'), idle('seventh'), idle('extra')];
  return grantedRolesFixture(atheist, { extras: setup, seats, decide(q, req) {
    if (q.form?.type === 'abilitySet') {
      expect(req.kind).toBe('storyteller');
      const selection = choices.shift();
      return selection === 'keep' ? q.form.selected : selection ?? [];
    }
    if (q.type === 'choosePlayer') {
      const candidates = q.candidates.map((p: {seat: number}) => p.seat) as number[];
      const order = [...candidates.filter(s => s === target), ...candidates.filter(s => s !== target && s !== 1), ...candidates.filter(s => s === 1)];
      const size = q.count.allowedCounts?.find((n: number) => n > 0) ?? Math.max(1, q.count.min);
      return [...new Set(order)].slice(0, Math.min(size, q.count.max));
    }
    if (q.type === 'chooseRole') return q.candidates.find((p: {id: string}) => p.id === 'extra')?.id ?? q.candidates[0].id;
    if (q.type === 'chooseOption') return q.options[0].id;
    if (q.type === 'vote') return { votes: vote ? 1 : 0 };
    if (q.form?.type === 'roleListInformation') return q.form.value;
    if (q.form?.type === 'information') return q.form.value;
    if (q.form?.type === 'booleanRuling') return false;
  } });
}

it('所有注册的邪恶角色均明确评估，未审核的能力不会自动开放', () => {
  expect([...Object.keys(usableAbilities), ...Object.keys(unavailableAbilities)].sort())
    .toEqual(evil.map(p => p.id).sort());
});

it.each(Object.keys(usableAbilities))('说书人持有 %s，验证首夜、白天、次夜及撤销', async role => {
  const game = await start([[role], 'keep', []]);
  const { state } = game.engine;
  const current = () => state.grantedAbilities?.filter(g => g.sourceRole === atheist.id) ?? [];
  expect(current()).toMatchObject([{ seat: STORYTELLER_SEAT, role }]);
  const id = current()[0]!.id;
  await game.next();
  expect(current()[0]?.id).toBe(id);
  if (state.status !== 'ended') {
    await game.next();
    expect(current()).toHaveLength(0);
  }
  for (const request of game.requests.filter(r => r.kind === 'choose')) {
    expect(JSON.stringify(request.question)).not.toMatch(/atheist|无神论者|abilitySet/);
  }
  const revealed = disclosedJournal(state.journal.entries);
  expect(JSON.stringify(revealed)).not.toMatch(/chooseAbilities|"sourceRole":"atheist"/);
});

it('多选时遵守首夜限制，死亡后仍能调整，且只撤掉指定的能力', async () => {
  const game = await start([['poisoner', 'imp'], ['imp']]);
  const { state } = game.engine;
  expect(state.players.every(p => p.alive)).toBe(true);
  expect(state.players[2]?.status.effects.some(e => e.kind === 'poisoned')).toBe(true);
  await game.control().kill({ seat: 1, alive: true });
  await game.next();
  expect(state.grantedAbilities?.map(g => g.role)).toEqual(['imp']);
  expect(state.players[2]?.alive).toBe(false);
  expect(state.players[2]?.status.effects.some(e => e.kind === 'poisoned' && e.state === 'active')).toBe(false);
});

it('不能利用移除、重选来重复刺杀', async () => {
  const game = await start([['assassin'], 'keep', [], ['assassin']]);
  await game.next();
  await game.next();
  await game.next();
  expect(game.requests.filter(r => (r.question as any).type === 'choosePlayer' && (r.question as any).roleId === 'assassin')).toHaveLength(1);
});

it('夜里选择的女巫能力在白天提名时生效，没有说书人授权记录对玩家公开', async () => {
  const game = await start([['witch']]);
  await game.engine.dispatch({ type: 'enterDay', actor: st });
  await game.engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 3 }, nominee: 2 });
  expect(game.engine.state.players[2]?.alive).toBe(false);
  expect(JSON.stringify(game.engine.state.journal.entries.filter(e => e.audience.kind === 'public')))
    .not.toMatch(/witch|atheist|说书人|女巫|无神论者/);
});

it('保留魔鬼代言人会实际保护处决目标，且第二晚不能再选此人', async () => {
  const { engine, requests } = await start([['devilsadvocate'], 'keep'], 3, true);
  await engine.dispatch({ type: 'enterDay', actor: st });
  await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat: 2 }, nominee: 3 });
  await engine.dispatch({ type: 'execute', actor: st });
  expect(engine.state.dayState.executedToday).toBe(true);
  expect(engine.state.players[2]?.alive).toBe(true);
  await engine.dispatch({ type: 'endDay', actor: st });
  await engine.dispatch({ type: 'enterNight', actor: st });
  const latest = requests.findLast(r => (r.question as any).type === 'choosePlayer')?.question as {candidates: {seat: number}[]};
  expect(latest.candidates.map(p => p.seat)).not.toContain(3);
});

it('麻脸巫婆次夜新获得时立即行动，但不会改变无神论者或产生邪恶角色', async () => {
  const game = await start([[], ['pithag']]);
  await game.next();
  expect(game.engine.state.players[2]?.role).toBe('extra');
  for (const { question } of game.requests) {
    const choice = question as {type: string; candidates: { seat?: number; team?: string; id?: string }[]};
    if (choice.type === 'choosePlayer') expect(choice.candidates.some(p => p.seat === 1)).toBe(false);
    if (choice.type === 'chooseRole') expect(choice.candidates.every(r => r.id !== 'atheist' && r.team === 'townsfolk')).toBe(true);
  }
});

it('只有两名玩家存活时按通常规则判负，说书人和授予的能力不计入人数', async () => {
  const game = await start([['imp', 'poisoner']]);
  for (const seat of [1, 2, 3, 4, 5]) await game.control().kill({ seat, alive: true });
  await game.control().checkWin();
  expect(game.engine.state.verdict).toMatchObject({ reason: 'two-players-left', winner: 'evil' });
});

it('只允许勾选经过审核且不重复的邪恶能力', async () => {
  const game = await start([[]]);
  const q = game.requests.find(r => (r.question as any).form?.type === 'abilitySet')!;
  for (const input of [['imp', 'imp'], ['fanggu'], ['atheist'], ['villager'], ['unknown'], 'imp'])
    expect(() => q.parse(input)).toThrow();
});
