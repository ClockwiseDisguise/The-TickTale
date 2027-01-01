import { expect, it } from 'vitest';
import { host, session } from './jinx-room-fixture';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';

const yes = { confirmed: true };

it('麻脸巫婆将自己变为召唤师后，第二只恶魔出现仍由说书人裁定死亡', async () => {
  const { game, answer, read, summon, own } = await session(['pithag', 'slayer', 'soldier', 'virgin', 'imp'], ['summoner', 'leviathan']);
  try {
    for (const type of ['enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const second = game.dispatch({ type: 'enterNight' }, host);
    await answer({ seats: [1], role: 'summoner' });
    await answer(yes);
    await answer([4]);
    await answer(yes);
    await second;
    for (const type of ['enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const third = game.dispatch({ type: 'enterNight' }, host);
    await summon(3, 'leviathan');
    await answer([]);
    await answer([2]);
    await answer(yes);
    await answer(false);
    await third;
    expect(game.state.players[1]?.alive).toBe(true);
    expect(own(1, 'N3')).toHaveLength(2);
    expect(own(2, 'N3')).toEqual([]);
    expect(read().log.join('')).toMatch(/未指定额外死亡目标.*说书人.*造魔规则.*免于死亡/);
  } finally { game.close(); }
});

it('帽匠换角中选小怪宝后另选男爵，确认照看者且不重算开局人数', async () => {
  const { game, answer, read } = await session(['goblin', 'slayer', 'soldier', 'virgin', 'hatter', 'imp'], ['lil-monsta', 'baron']);
  try {
    for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
    await game.dispatch({ type: 'storytellerKill', target: 5 }, host);
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    for (const step of ['goblin', 'lil-monsta', yes, 'baron', []]) await answer(step);
    await night;
    expect(game.state.players[5]?.role).toBe('baron');
    expect(game.state.demonHolderSeat).toBe(6);
    const log = read().log.join('');
    expect(log).toMatch(/6号.*照看小怪宝.*男爵/);
    expect(log).not.toContain('外来者数量增加');
  } finally { game.close(); }
});

it('赏金猎人首夜先指定转邪镇民，再单独选择告知对象', async () => {
  const { game, answer, read, next, own } = await session(['bountyhunter', 'soldier', 'mayor', 'goblin', 'imp'], [], new Map());
  expect(game.pending).toEqual([]);
  expect(game.knownIdentity(2)?.alignment).toBe('good');
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    const decision = await next();
    expect(decision).toMatchObject({ kind: 'storyteller', question: {
      type: 'choosePlayer', candidates: [{ seat: 1 }, { seat: 2 }, { seat: 3 }], count: { min: 1, max: 1 },
    } });
    expect(game.snapshot(host).actionCards?.find(card => card.decisionId === decision.id))
      .toMatchObject({ displayRoleId: 'bountyhunter', phaseKey: 'N1' });
    await answer([2]);
    await next();
    expect(game.knownIdentity(2)).toEqual({ role: 'soldier', alignment: 'evil' });
    const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
    const option = plan.options.find(item => item.message.type === 'bountyHunterPlayer' && item.message.player.seat === 4)!;
    await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
    await night;
    expect(own(1, 'N1')).toMatchObject([{ message: { type: 'bountyHunterPlayer', player: { seat: 4 } } }]);
    expect(read().log.join('')).toMatch(/赏金猎人在场，说书人指定.*2.*由善良转为邪恶/);
  } finally { game.close(); await Promise.allSettled([night]); }
});

it('卡扎力用邻座赏金猎人创建提线木偶，善良认知和实际身份分离，不额外转邪', async () => {
  const { game, answer, read, next } = await session(['kazali', 'bountyhunter', 'soldier', 'virgin', 'mayor'], ['marionette', 'artist']);
  try {
    const messages = () => game.journalPage({ kind: 'player', seat: 2 }, { afterOffset: 0, epoch: 'initial', limit: 500 }).entries
      .flatMap(({ event }) => event.type === 'information.received' ? [event.actualMessage] : []);
    const dealt = messages();
    expect(dealt).toEqual([{ type: 'identity', role: 'bountyhunter', alignment: 'good' }]);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await next();
    if (mapGameSnapshot(game.snapshot(host))!.decisions[0]!.roles.length) {
      await answer({ seats: [2], roles: ['marionette'] });
    } else {
      await answer([2]);
      await answer('marionette');
    }
    await answer(yes);
    await answer('artist');
    await night;
    expect(game.state.players[1]).toMatchObject({ role: 'marionette', alignment: 'evil' });
    expect(game.state.players.filter(p => p.alignment === 'evil')).toHaveLength(2);
    expect(messages()).toEqual([...dealt, { type: 'identity', role: 'artist', alignment: 'good' }]);
    expect(read().log.join('')).toMatch(/提线木偶.*认知身份是艺术家/);
  } finally { game.close(); }
});
