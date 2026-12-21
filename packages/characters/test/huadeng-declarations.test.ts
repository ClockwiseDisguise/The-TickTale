import { expect, it } from 'vitest';
import { createDayBus, journalEntriesFor, projectKnownDayAbilities } from '@ticktale/core';
import { table } from './huadeng-host.js';

function fixture(answers: unknown[]) {
  const h = table(['geling', 'yishi', 'soldier', 'poisoner', 'imp'], answers);
  const ctx = (seat: number) => h.factory.buildContext(h.at(seat));
  const bus = createDayBus(h.state, { registry: h.registry, buildContext: h.factory.buildContext,
    buildGrantedContext: grant => h.factory.buildGrantedContext!(grant) });
  const declare = async (seat: number, tag: 'geling' | 'yishi', text?: string) => {
    h.state.phase = 'day';
    const claim = { type: 'custom', tag, text } as const;
    await bus.emit({ type: 'publicClaim', player: h.at(seat), claim });
    await h.registry.get(tag)!.dayAbilities!.declarations![0]!.perform?.(ctx(seat), claim);
    h.state.phase = 'night';
  };
  const remaining = (seat: number) => projectKnownDayAbilities(h.registry, {
    seat, role: h.at(seat).role, day: h.state.dayNumber, entries: h.state.journal.entries,
  }).remaining;
  const poison = (target: number) => ctx(4).update(d => { d.effects.create({ target, kind: 'poisoned' }); });
  const recover = (target: number) => ctx(4).update(d => { d.effects.purify(target, 'poisoned'); });
  return { ...h, ctx, declare, remaining, poison, recover };
}

const hands = ['skipShow', 'skipShow', 'attend', 'skipShow', 'attend'];

it('歌伶选中已死恶魔，白天中毒但当晚恢复仍死亡，报名不消耗死票', async () => {
  const h = fixture([...hands, [3, 5]]);
  await h.ctx(4).changeRole(h.at(4), 'pukka');
  await h.ctx(4).kill(h.at(5));
  await h.ctx(4).announceLife(h.at(5));
  const votes = h.at(5).votes;
  await h.poison(1);
  await h.declare(1, 'geling');
  expect(h.at(5).votes).toBe(votes);
  expect(h.remaining(1)).toBe(0);
  expect(h.at(1).alive).toBe(true);
  expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 3 }).map(e => e.event))
    .toContainEqual({ type: 'ability.announced', text: '1号的演出观众：3号、5号。', fact: { key: 'geling.audience', seat: 1, value: [3, 5] } });
  await h.recover(1);
  await h.act(1);
  expect(h.at(1).alive).toBe(false);
  expect(h.info(1)).toEqual([]);
});

it('观众事后变恶魔不会致死，下一天再次公开演出也不能重新发动', async () => {
  const h = fixture([...hands, [3], ...hands, [5]]);
  await h.declare(1, 'geling');
  await h.ctx(4).changeRole(h.at(3), 'pukka');
  await h.act(1);
  h.state.dayNumber++;
  expect(h.remaining(1)).toBe(0);
  await h.declare(1, 'geling');
  await h.act(1);
  expect(h.at(1).alive).toBe(true);
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced')).toHaveLength(2);
  expect(h.state.journal.entries.filter(e => e.event.type === 'rule.applied' && e.event.rule === 'abilityConsumed')).toHaveLength(1);
});

it('夜晚中毒阻止当夜死亡，不延至次夜；无人报名时直接公布空名单', async () => {
  const h = fixture([...hands, [5]]);
  await h.declare(1, 'geling');
  await h.poison(1);
  await h.act(1);
  await h.recover(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(1).alive).toBe(true);
  const empty = fixture(Array(5).fill('skipShow'));
  await empty.declare(1, 'geling');
  expect(empty.remaining(1)).toBe(0);
  expect(empty.state.journal.entries.some(({event}) => event.type === 'ability.announced' && event.text.endsWith('无人。'))).toBe(true);
});

it('驿使按实际送达的回答记忆，两次是后仍可声明，醉毒下得否后耗尽', async () => {
  const h = fixture([{ type: 'yishiAnswer', role: 'imp', yes: false }]);
  await h.act(2);
  expect(h.info(2)).toEqual([]);
  for (const day of [1, 2, 3]) {
    h.state.dayNumber = day;
    expect(h.remaining(2)).toBe(1);
    if (day === 1) await h.poison(2);
    await h.declare(2, 'yishi', 'imp');
    expect(h.remaining(2)).toBe(0);
    if (day === 1) await h.recover(2);
    if (day === 3) await h.poison(2);
    await h.act(2);
  }
  h.state.dayNumber++;
  expect(h.remaining(2)).toBe(0);
  await h.declare(2, 'yishi', 'imp');
  await h.act(2);
  expect(h.info(2)).toEqual([true, true, false].map(yes => ({ type: 'yishiAnswer', role: 'imp', yes })));
  expect(journalEntriesFor(h.state.journal, { kind: 'player', seat: 1 })
    .some(({event}) => event.type === 'information.received' || event.type === 'rule.applied')).toBe(false);
});
