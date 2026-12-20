import { describe, expect, it } from 'vitest';
import { createGameLoop, projectKnownDayAbilities } from '@ticktale/core';
import { table } from './huadeng-host.js';

function game(roles: string[], answers: unknown[] = []) {
  const h = table(roles, answers, 1);
  const loop = createGameLoop({ ...h, contexts: h.factory });
  const guess = (seat: number, target: number) =>
    loop.privateVisit(seat, { type: 'shusheng', question: String(target) }, 'guess-' + seat + '-' + target);
  const invitations = (seat: number) => projectKnownDayAbilities(h.registry, {
    seat, role: h.at(seat).role, day: h.state.dayNumber, entries: h.state.journal.entries,
  }).abilities.filter(item => item.role === 'shusheng');
  const resolve = async (...seats: number[]) => {
    h.state.phase = 'night';
    for (const seat of seats) await h.act(seat);
  };
  return { ...h, loop, guess, invitations, resolve };
}

describe('书生', () => {
  it('额外击杀选中半仙时，转向与回执按猜中的恶魔归属', async () => {
    const h = game(['shusheng', 'banxian', 'imp', 'slayer', 'monk'], [[2]]);
    await h.act(1);
    await h.loop.enterDay();
    await h.guess(3, 1);
    await h.resolve(1);
    expect(h.at(2).alive).toBe(true);
    expect(h.at(3).alive).toBe(false);
    expect(h.context(1).history.redirectedActors).toEqual([3]);
    expect(h.context(1).history.nightInteractions).toContainEqual({actor:3, target:3, alignment:'evil', kind:'choice'});
    expect(h.state.journal.entries.filter(({ event }) => event.type === 'choice.made')).toMatchObject([
      { phase: 'day', event: { chooserSeat: 3, selection: { seats: [1] } } },
      { phase: 'night', event: { chooserSeat: 3, selection: { seats: [2] } } },
    ]);
  });

  it.each([1, 3])('多名书生和恶魔共用一次机会，先猜 %i 号时另一名恶魔仍可提交且不知是否用过', async first => {
    const h = game(['shusheng', 'shusheng', 'poisoner', 'vigormortis', 'imp', 'slayer'], [[3]]);
    await h.act(1);
    await h.act(2);
    await h.loop.enterDay();
    expect(h.info(4)).toEqual([{ type: 'roleInPlay', role: 'shusheng' }]);
    expect(h.info(5)).toEqual(h.info(4));
    expect(h.info(1)).toEqual([]);
    await expect(h.guess(3, 1)).rejects.toThrow('private visit is unavailable');
    await h.guess(4, first);
    expect(h.invitations(4)).toMatchObject([{ remaining: 0 }]);
    expect(h.invitations(5)).toMatchObject([{ remaining: 1 }]);
    await expect(h.guess(4, 2)).rejects.toThrow('private visit is unavailable');
    await h.guess(5, 2);
    expect(h.invitations(5)).toMatchObject([{ remaining: 0 }]);
    expect(h.info(4)).toEqual(h.info(5));
    await h.resolve(1, 2);
    expect(h.at(3).alive).toBe(first !== 1);
    const deaths = h.state.journal.entries.flatMap(({ event }) => event.type === 'death.resolved' ? [event] : []);
    expect(deaths).toMatchObject(first === 1 ? [{ sourceSeat: 4, seat: 3, tags: [] }] : []);
    expect(h.state.retainedAbilities ?? []).toEqual([]);
    expect(h.state.journal.entries.some(({ event }) => event.type === 'attack.declared')).toBe(false);
  });

  it.each([true, false])('可猜已死书生，原恶魔换角后仍由本人选人。换角 %s', async changed => {
    const h = game(['shusheng', 'imp', 'soldier', 'slayer', 'poisoner', 'vigormortis'], [[3]]);
    await h.act(1);
    await h.context(4).kill(h.at(1));
    await h.loop.enterDay();
    await h.guess(2, 1);
    if (changed) await h.context(4).changeRole(h.at(2), 'slayer');
    await h.resolve(1);
    expect(h.at(3).alive).toBe(!changed);
    expect(h.state.journal.entries.filter(({ phase, event }) => phase === 'night' && event.type === 'choice.made'))
      .toMatchObject([{ event: { chooserSeat: 2, grantedByOther: true, selection: { seats: [3] } } }]);
  });

  it('死后变成书生不通知恶魔，即便有其他书生在场也不能猜中该座位', async () => {
    const h = game(['slayer', 'imp', 'soldier', 'shusheng', 'poisoner']);
    await h.context(3).kill(h.at(1));
    await h.context(3).changeRole(h.at(1), 'shusheng');
    await h.act(1);
    expect(h.invitations(2)).toEqual([]);
    await h.act(4);
    await h.loop.enterDay();
    await h.guess(2, 1);
    await h.resolve(1, 4);
    expect(h.state.journal.entries.some(({ phase, event }) => phase === 'night' && event.type === 'choice.made')).toBe(false);
  });

  it('猜测前已经变成非恶魔的座位不能耗用其他恶魔的机会', async () => {
    const h = game(['shusheng', 'imp', 'soldier', 'slayer', 'vigormortis'], [[4]]);
    await h.act(1);
    await h.loop.enterDay();
    const identity = await h.context(4).changeRole(h.at(2), 'monk');
    await expect(h.guess(2, 1)).rejects.toThrow('private visit is unavailable');
    await h.context(4).informPlayer(h.at(2), { type: 'identity', ...identity! });
    expect(h.invitations(2)).toEqual([]);
    await expect(h.guess(2, 1)).rejects.toThrow('private visit is unavailable');
    await h.guess(5, 1);
    await h.resolve(1);
    expect(h.at(4).alive).toBe(false);
  });

  it('中途获得书生能力向恶魔发通知，新恶魔单独补发，原有恶魔不重复收取', async () => {
    const h = game(['slayer', 'imp', 'soldier', 'monk', 'poisoner']);
    const grant = await h.context(1).grantAbility!({ role: 'shusheng' });
    const ctx = h.factory.buildNightContext({ owner: h.at(1), granted: grant, role: 'shusheng', nightNumber: 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
    await h.registry.get('shusheng')!.hooks.onFirstNight!(ctx);
    await h.context(3).changeRole(h.at(5), 'vigormortis');
    const notice = { type: 'roleInPlay', role: 'shusheng' };
    expect(h.info(2)).toEqual([notice]);
    expect(h.info(5).filter(info => info.type === 'roleInPlay')).toEqual([notice]);
    await h.loop.enterDay();
    await h.guess(2, 1);
    expect(h.factory.buildGrantedContext!(grant).state.shushengPending).toMatchObject({ actor: 2, night: 2 });
  });
});
