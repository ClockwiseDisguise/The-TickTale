// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { AccountId } from '@ticktale/core';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { receiptCopy } from '../../src/features/game/actions/roleReceiptCopy';
import { confirmationPresentation } from '../../src/features/game/actions/actionReferenceCopy';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { host, session } from './jinx-room-fixture';

afterEach(cleanup);

const base = ['plaguedoctor', 'slayer', 'soldier', 'virgin', 'goblin', 'leviathan'];

it.each(['goon', 'ogre', 'politician', 'cultleader'])('麻脸巫婆变成邪恶 %s 后不能因自身能力转善', async role => {
  const { game, read, answer, own } = await session(['pithag', role === 'goon' ? 'monk' : 'artist', 'soldier', 'slayer', 'leviathan'], [role]);
  try {
    for (const type of ['enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer({ seats: [1], role });
    await answer({ confirmed: true });
    if (role === 'goon' || role === 'ogre') {
      await answer([role === 'goon' ? 1 : 2]);
      await answer({ confirmed: true });
    }
    await night;
    if (role === 'politician') {
      await game.dispatch({ type: 'enterDay' }, host);
      await game.dispatch({ type: 'storytellerKill', target: 5 }, host);
      expect(read().log.join('')).toContain('善良阵营获胜');
    }
    expect(game.state.players[0]).toMatchObject({ role, alignment: 'evil' });
    expect(own(1, 'N2')).toContainEqual({ type: 'information', message: { type: 'identity', role, alignment: 'evil' } });
    expect(own(3, 'N2')).toEqual([]);
    expect(read().log.filter(text => text.includes('不能通过自身能力转为善良'))).toHaveLength(1);
  } finally { game.close(); }
});

it.each(['spy', 'evil', 'good'])('食人魔选择间谍或陌客时的登记与私信 %s', async reading => {
  const { game, read, answer, own } = await session(reading === 'spy'
    ? ['ogre', 'spy', 'poppygrower', 'soldier', 'virgin', 'leviathan']
    : ['ogre', 'recluse', 'soldier', 'baron', 'leviathan'], []);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([2]);
    await answer({ confirmed: true });
    if (reading !== 'spy') await answer({ alignment: reading });
    await night;
    expect(game.state.players[0]!.alignment).toBe(reading === 'good' ? 'good' : 'evil');
    expect(own(1, 'N1')).toMatchObject(reading === 'evil'
      ? [{ seats: [2] }, { message: { type: 'identity', role: 'ogre', alignment: 'evil' } }] : [{ seats: [2] }]);
    expect(own(2, 'N1')).toEqual([]);
    const log = read().log.join('');
    if (reading === 'spy') expect(log).toMatch(/选择2号.*作为朋友.*间谍.*登记为邪恶.*转为邪恶/);
    if (reading === 'evil') expect(log).toMatch(/选择2号.*作为朋友.*陌客.*登记为邪恶.*获知自己的阵营/);
    if (reading === 'good') expect(log).not.toContain('登记为邪恶');
  } finally { game.close(); }
});

it.each([['clockmaker', 'leviathan', '利维坦'], ['king', 'leviathan', '利维坦'], ['king', 'riot', '暴乱']])('%s 与 %s 实际收信与说书人的相克判定分离', async (role, demon, demonName) => {
  const clock = role === 'clockmaker';
  const { game, read, answer, next, own } = await session(clock
    ? ['summoner', 'soldier', 'slayer', 'clockmaker', 'virgin']
    : ['soldier', 'king', 'slayer', 'goblin', demon], clock ? ['leviathan'] : []);
  try {
    if (!clock) {
      const first = game.dispatch({ type: 'enterNight' }, host);
      await answer({ confirmed: true });
      await first;
      expect(own(2, 'N1')).toEqual([]);
      await game.dispatch({ type: 'enterDay' }, host);
      await game.dispatch({ type: 'storytellerKill', target: 1 }, host);
      await game.dispatch({ type: 'endDay' }, host);
    }
    const night = game.dispatch({ type: 'enterNight' }, host);
    await next();
    const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
    const option = plan.options.find(item => clock || (item.message.type === 'kingRole' && item.message.role === demon))!;
    await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
    await night;
    if (clock) {
      expect(own(4, 'N1')).toEqual([{ type: 'information', message: { type: 'demonMinionDistance', count: 0 } }]);
      expect(read().log.join('')).toMatch(/召唤师.*被视为恶魔/);
    } else {
      expect(own(2, 'N2')).toMatchObject([{ message: { type: 'kingRole', role: demon } }]);
      expect(read().log.join('')).toContain('得知，' + demonName + '仍然存活');
    }
  } finally { game.close(); }
});

it.each(['cultleader', 'goon'])('科学怪人授予 %s 时排除禁授角色，恶魔不能转善', async gift => {
  const { game, read, next, answer, own } = await session(['boffin', 'soldier', 'slayer', 'monk', 'leviathan'],
    ['drunk', 'heretic', 'ogre', 'politician', 'hermit', 'cultleader', 'goon']);
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    await next();
    expect([...(mapGameSnapshot(game.snapshot(host))!.decisions[0]?.roles ?? [])].sort()).toEqual(['cultleader', 'goon']);
    await answer(gift);
    await first;
    expect(own(1, 'N1')).toMatchObject([{ message: { type: 'abilityGrant', direction: 'given', role: gift } }]);
    expect(own(5, 'N1')).toMatchObject([{ message: { type: 'abilityGrant', direction: 'received', role: gift } }]);
    if (gift === 'goon') {
      await game.dispatch({ type: 'enterDay' }, host);
      await game.dispatch({ type: 'endDay' }, host);
      const second = game.dispatch({ type: 'enterNight' }, host);
      await answer([5]);
      await answer({ confirmed: true });
      await second;
      expect(read().log.join('')).toMatch(/僧侣.*醉酒.*未能守护/);
      expect(own(5, 'N2')).toEqual([]);
    }
    expect(game.state.players[4]).toMatchObject({ role: 'leviathan', alignment: 'evil' });
    expect(read().log.join('')).toContain('阵营不变');
  } finally { game.close(); }
});

it.each([1, 3])('场上有 %i 名村夫时，科学怪人只能在还有标记时授予村夫能力', async count => {
  const { game, read, next, answer, own } = await session(
    ['boffin', ...(count === 1 ? ['soldier', 'slayer'] : ['villageidiot', 'villageidiot']), 'villageidiot', 'leviathan'], ['mayor']);
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    if (count === 3) await answer([4]);
    await next();
    const roles = mapGameSnapshot(game.snapshot(host))!.decisions[0]?.roles;
    expect(roles?.includes('villageidiot')).toBe(count === 1);
    await answer(count === 1 ? 'villageidiot' : 'mayor');
    if (count === 1) await answer([4]);
    for (let i = 0; i < (count === 1 ? 2 : 3); i++) {
      await answer([2]);
      await next();
      const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
      await answer({ planId: plan.id, revision: plan.revision, optionId: plan.options[0]!.id });
    }
    await first;
    expect(own(5, 'N1')?.[0]).toMatchObject({ message: { role: count === 1 ? 'villageidiot' : 'mayor' } });
    if (count === 1) expect(read().log.join('')).toMatch(/5号.*利维坦.*借村夫的能力.*4号.*醉酒/);
  } finally { game.close(); }
});

it.each(['mastermind', 'boffin', 'organgrinder', 'summoner'])('炼金术士的 %s 配方、实际获得和私信分离', async ability => {
  const { game, read, answer, own } = await session(
    ['alchemist', 'soldier', 'slayer', ability === 'organgrinder' ? ability : 'goblin', ability === 'summoner' ? 'virgin' : 'imp'],
    [ability, 'mayor', 'imp', 'leviathan'], new Map([[1, { ability }]]));
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    if (ability === 'boffin') await answer('mayor');
    if (ability === 'organgrinder') for (let i = 0; i < 2; i++) {
      await answer([]);
      await answer({ confirmed: true });
    }
    await first;
    const formula = { message: { type: 'roleInPlay', role: ability } };
    expect(own(1, 'N1')).toMatchObject(ability === 'organgrinder' ? [formula, { seats: [] }] : [formula]);
    expect(own(3, 'N1')).toEqual([]);
    if (ability === 'mastermind') expect(read().log.join('')).toContain('配方是主谋，没有主谋的能力');
    if (ability === 'boffin') expect(own(5, 'N1')).toMatchObject([{ message: { type: 'abilityGrant', role: 'mayor' } }]);
    if (ability === 'organgrinder') expect(read().log.join('')).toMatch(/炼金术士与街头风琴手的相克使1号.*4号.*同时醉酒/);
    if (ability === 'summoner') {
      for (const type of ['enterDay', 'endDay', 'enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
      const third = game.dispatch({ type: 'enterNight' }, host);
      await answer('leviathan');
      await answer({ confirmed: true });
      await answer([2]);
      await third;
      expect(own(1, 'N3')).toEqual([{ type: 'selection', seats: [], roles: ['leviathan'] }]);
      expect(own(2, 'N3')).toMatchObject([{ message: { type: 'identity', role: 'leviathan' } }]);
      expect(read().log.join('')).toMatch(/炼金术士.*借召唤师的能力.*利维坦.*说书人指定2号/);
    }
  } finally { game.close(); }
});

it.each([['spy', 'magician'], ['widow', 'magician'], ['spy', 'poppygrower'], ['widow', 'poppygrower']])(
  '%s 在 %s 生效时的魔典权限、落难少女中毒与通知顺序', async (role, blocker) => {
    const owner = 'reader' as AccountId;
    const player = { kind: 'player', seat: 1 } as const;
    const { game, read, next, answer, own } = await session([role, blocker, 'slayer', 'virgin', 'imp', 'damsel'], [], undefined, owner);
    const night = game.dispatch({ type: 'enterNight' }, host);
    try {
      await next();
      const introduction = read().groups.find(group => group.label === '落难少女')!.cards.find(card => card.action.decision)!;
      expect(confirmationPresentation(introduction.action)).toMatchObject({ targetSeats: [], buttonLabel: '确认不发送' });
      await answer({ confirmed: true });
      if (blocker === 'magician') {
        await answer({ confirmed: true });
        const display = game.snapshot(player, owner).grimoire!;
        expect(display.state).toBe('ready');
        game.grimoireOperation('open', display.id!, player, owner);
        const rows = game.snapshot(player, owner).grimoire!.players!;
        for (const seat of [2, 5]) expect(rows.find(row => row.seat === seat))
          .toMatchObject({ role: null, alignment: null, perceivedRole: null });
        expect(rows.find(row => row.seat === 6)).toMatchObject({ role: 'damsel', poisoned: true });
        expect(game.snapshot({ kind: 'player', seat: 3 }).grimoire).toBeUndefined();
        game.grimoireOperation('finish', display.id!, player, owner);
        expect(game.snapshot(player, owner).grimoire?.players).toBeUndefined();
      }
      if (role === 'widow') {
        await answer([3]);
        await answer({ confirmed: true });
        await answer([4]);
      }
      await night;
      const { log } = read();
      const masked = blocker === 'magician';
      expect(log.filter(text => text.includes(masked ? '已隐藏恶魔和魔术师' : '不能查看魔典'))).toHaveLength(1);
      expect(own(1, 'N1')).toEqual([
        ...(masked ? [{ type: 'grimoireReceipt', opened: true, completed: true }] : []),
        ...(role === 'widow' ? [{ type: 'selection', seats: [3], roles: [] }] : []),
      ]);
      expect(own(6, 'N1')).toEqual([]);
      expect(own(4, 'N1')).toMatchObject(role === 'widow' ? [{ message: { type: 'roleInPlay', role: 'widow' } }] : []);
      if (role === 'widow') expect(log.join('')).toMatch(/查看.*魔典.*使3号.*中毒.*4号.*寡妇在场/);
      const privateLog = game.journalPage(player, { afterOffset: 0, epoch: 'initial', limit: 500 });
      expect(privateLog.entries.some(entry => entry.event.type === 'interaction.applied')).toBe(false);
    } finally { game.close(); await night.catch(() => {}); }
  });

it.each([
  ['leviathan', 'farmer', '农夫'], ['leviathan', 'banshee', '报丧女妖'], ['leviathan', 'ravenkeeper', '守鸦人'],
  ['leviathan', 'sage', '贤者'], ['riot', 'farmer', '农夫'], ['riot', 'banshee', '报丧女妖'],
])('%s 命中 %s，分开回看选择与后续行动，恶魔不收到目标的私信', async (demon, role, name) => {
    const { game, answer, own, next, read } = await session([role, 'soldier', 'slayer', 'goblin', demon], []);
    try {
      for (const type of ['enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
      const night = game.dispatch({ type: 'enterNight' }, host);
      await answer([1]);
      await answer({ confirmed: true });
      if (role === 'farmer' || role === 'ravenkeeper') {
        await next();
        if (role === 'farmer') expect(mapGameSnapshot(game.snapshot(host))!.decisions[0]!.candidates).toEqual([2, 3]);
        await answer([2]);
      }
      if (role === 'ravenkeeper' || role === 'sage') {
        await next();
        const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
        const option = plan.options.find(item => item.message.type === 'playerRole'
          || (item.message.type === 'demonKillerAmongTwo' && item.message.players[0].seat === 4))!;
        await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
      }
      await night;
      const { log, groups } = read();
      expect(groups.find(group => group.label === (demon === 'riot' ? '暴乱' : '利维坦'))?.cards[0]?.action.targets).toEqual(['1']);
      expect(log.join('')).toContain('按与' + name + '的相克规则选择了1号');
      expect(own(5, 'N2')).toEqual([{ type: 'selection', seats: [1], roles: [] }]);
      for (const seat of [3, 4]) expect(own(seat, 'N2')).toEqual([]);
      expect(game.state.players[0]!.alive).toBe(role !== 'banshee');
      if (role === 'banshee') {
        expect(log.join('')).toMatch(/1号.*死亡并触发报丧女妖的能力/);
        const publicLog = game.journalPage({ kind: 'player', seat: 3 }, { afterOffset: 0, epoch: 'initial', limit: 500 });
        expect(publicLog.entries.map(entry => entry.event)).toContainEqual(expect.objectContaining({
          type: 'ability.announced', fact: { key: 'banshee.activation', seat: 1, value: true },
        }));
        await game.dispatch({ type: 'enterDay' }, host);
        expect(game.snapshot({ kind: 'player', seat: 1 }).dayPolicy).toMatchObject({
          allowWhileDead: true, maxNominationsPerDay: 2, maxVotesPerNomination: 2, consumeDeadVote: false,
        });
      } else if (role === 'farmer') {
        expect(own(2, 'N2')).toMatchObject([{ message: { type: 'identity', role: 'farmer' } }]);
        expect(own(1, 'N2')).toEqual([]);
      } else if (role === 'ravenkeeper') {
        expect(own(1, 'N2')).toMatchObject([{ seats: [2] }, { message: { type: 'playerRole', player: { seat: 2 }, role: 'soldier' } }]);
      } else {
        expect(own(1, 'N2')).toMatchObject([{ message: { type: 'demonKillerAmongTwo', players: [{ seat: 4 }, { seat: 5 }] } }]);
        const receipt = groups.flatMap(group => group.cards).find(card => card.action.information?.messageType === 'demonKillerAmongTwo')!;
        expect(receiptCopy(receipt.action, 'player')).toContain('选中你的恶魔');
        expect(receiptCopy(receipt.action, 'storyteller')).toContain('选中贤者的恶魔');
        expect(log.join('')).toContain('选中自己的恶魔');
      }
    } finally { game.close(); }
  });

it('魔术师在场时恶魔看到两侧邻座，确认内容和实际收信均不标注提线木偶', async () => {
  const { game, answer, own, next } = await session(['mayor', 'marionette', 'imp', 'slayer', 'magician', 'soldier', 'virgin'],
    ['saint', 'chef', 'monk', 'butler'], new Map([[2, { disguise: 'saint' }]]));
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer(true);
    const question = (await next()).question;
    await answer(true);
    await answer(['chef', 'monk', 'butler']);
    await night;
    expect(question).toMatchObject({ form: { audience: 'demon' } });
    expect(question).not.toHaveProperty('form.marionetteSeats');
    const received = own(3, 'N1')![0];
    expect(received).toMatchObject({ message: { type: 'teamRecognition', minions: expect.arrayContaining([{ seat: 2 }, { seat: 4 }, { seat: 5 }]) } });
    expect(received).not.toHaveProperty('message.marionetteSeats');
    expect(own(2, 'N1')).toEqual([]);
    expect(own(4, 'N1')).toEqual([]);
  } finally { game.close(); }
});

it('炸弹人换角保留原阵营，只有被选玩家收到身份，回看不重复结算', async () => {
  const { game, answer, own, read } = await session(base, ['boomdandy']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('boomdandy');
    await answer([2]);
    await death;
    expect(game.state.players[1]).toMatchObject({ role: 'boomdandy', alignment: 'good' });
    const { log, groups } = read();
    expect(groups.find(group => group.label === '瘟疫医生')?.cards[1]?.action.targets).toEqual(['2']);
    expect(log.filter(text => text.includes('炸弹人'))).toEqual([expect.stringMatching(/2号.*猎手.*变为炸弹人/)]);
    expect(own(2, 'D1')).toEqual([{ type: 'information', message: { type: 'identity', role: 'boomdandy', alignment: 'good' } }]);
    for (const seat of [1, 3, 4, 5, 6]) expect(own(seat, 'D1')).toEqual([]);
  } finally { game.close(); }
});

it.each(['slayer', 'magician', 'poppygrower'])('新提线木偶只有一个合法邻座，恶魔获知受在场角色 %s 约束', async role => {
  const { game, answer, own, read, next } = await session(['plaguedoctor', role, 'soldier', 'goblin', 'virgin', 'leviathan'], ['marionette', 'saint']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('marionette');
    expect((await next()).question).toMatchObject({ type: 'chooseRole' });
    await answer('saint');
    await death;
    expect(game.state.players[4]!.role).toBe('marionette');
    expect(own(5, 'D1')).toEqual([{ type: 'information', message: { type: 'identity', role: 'saint', alignment: 'good' } }]);
    for (const seat of [1, 2, 3, 4]) expect(own(seat, 'D1')).toEqual([]);
    expect(own(6, 'D1')).toEqual(role === 'slayer'
      ? [{ type: 'information', message: { type: 'playerRole', player: { seat: 5 }, role: 'marionette' } }] : []);
    expect(read().log.join('').includes('得知5号 玩家 5是提线木偶')).toBe(role === 'slayer');
    expect(read().log.join('')).toMatch(/5号.*贞洁者.*变为提线木偶.*获知的身份为圣徒/);
  } finally { game.close(); }
});

it('说书人改选落难少女，玩家保留原选择，实际目标与公告分开发送', async () => {
  const { game, answer, own, read } = await session(['pithag', 'soldier', 'slayer', 'virgin', 'leviathan'], ['damsel']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer({ seats: [2], role: 'damsel' });
    await answer([3]);
    await answer({ confirmed: true });
    await answer({ confirmed: true });
    await night;
    const { log, groups } = read();
    const cards = groups.find(group => group.label === '麻脸巫婆')!.cards;
    expect(cards.map(item => item.action.targets)).toEqual([['2'], ['3'], []]);
    expect(log.join('')).toMatch(/原选2号.*说书人改为让3号.*变为落难少女/);
    expect(own(2, 'N2')).toEqual([]);
    expect(own(3, 'N2')).toMatchObject([{ message: { role: 'damsel', type: 'identity' } }]);
    expect(own(1, 'N2')).toMatchObject([{ seats: [2] }, { roles: ['damsel'] }, { message: { type: 'roleInPlay', role: 'damsel' } }]);
  } finally { game.close(); }
});

it('罂粟种植者生效时，召唤师只选角色，目标由说书人指定', async () => {
  const { game, answer, own, read } = await session(['summoner', 'soldier', 'slayer', 'virgin', 'poppygrower'], ['imp', 'leviathan']);
  try {
    for (const type of ['enterNight', 'enterDay', 'endDay', 'enterNight', 'enterDay', 'endDay'] as const)
      await game.dispatch({ type }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer('leviathan');
    await answer([2]);
    await answer({ confirmed: true });
    await night;
    const { log, groups } = read();
    const cards = groups.find(group => group.label === '召唤师')!.cards;
    expect(cards).toHaveLength(3);
    expect(cards[1]!.action.targets).toEqual(['2']);
    expect(log.join('')).toMatch(/召唤师.*选择了利维坦.*说书人指定2号/);
    expect(own(1, 'N3')).toEqual([{ type: 'selection', seats: [], roles: ['leviathan'] }]);
    expect(own(2, 'N3')).toMatchObject([{ message: { role: 'leviathan', alignment: 'evil' } }]);
  } finally { game.close(); }
});

it('白天变为双子后当夜仅向双方各告知一次，次夜不重复', async () => {
  const { game, answer, own } = await session(base, ['eviltwin']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('eviltwin');
    await answer([2]);
    await answer([5]);
    await death;
    expect(own(2, 'D1')).toMatchObject([{ message: { type: 'identity', role: 'eviltwin' } }]);
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer({ confirmed: true });
    await night;
    expect(own(2, 'N2')).toMatchObject([{ message: { type: 'playerRole', player: { seat: 5 }, role: 'goblin' } }]);
    expect(own(5, 'N2')).toMatchObject([{ message: { type: 'playerRole', player: { seat: 2 }, role: 'eviltwin' } }]);
    expect(own(3, 'N2')).toEqual([]);
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'endDay' }, host);
    await game.dispatch({ type: 'enterNight' }, host);
    expect(own(2, 'N3')).toEqual([]);
    expect(own(5, 'N3')).toEqual([]);
  } finally { game.close(); }
});

it.each(['scarlet-woman', 'fearmonger', 'goblin', 'spy', 'wraith'])('瘟疫医生转授 %s 给唯一爪牙，不改身份或重复询问', async role => {
  const { game, read, answer, own } = await session([...base.slice(0, 4), 'assassin', 'imp'], [role]);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer(role);
    await death;
    const { groups, log } = read();
    expect(game.state.players[4]!.role).toBe('assassin');
    expect(own(5, 'D1')).toMatchObject([{ message: { type: 'abilityGrant', role, direction: 'received' } }]);
    for (const seat of [1, 2, 3, 4, 6]) expect(own(seat, 'D1')).toEqual([]);
    expect(groups.find(item => item.label === '瘟疫医生')?.cards).toHaveLength(2);
    expect(log.filter(text => text.includes('获得'))).toEqual([expect.stringMatching(/5号.*刺客.*获得.*能力/)]);
    if (role === 'wraith') {
      await game.dispatch({ type: 'endDay' }, host);
      const night = game.dispatch({ type: 'enterNight' }, host);
      await answer([3]);
      await answer({ confirmed: true });
      await answer([]);
      await answer({ confirmed: true });
      await night;
      expect(own(5, 'N2')).toContainEqual({ type: 'information', message: { type: 'nightWake', seat: 6 } });
      for (const seat of [1, 2, 3, 4, 6]) expect(JSON.stringify(own(seat, 'N2'))).not.toContain('nightWake');
      expect(read().log.join('')).toMatch(/5号.*看到6号.*醒来/);
    }
  } finally { game.close(); }
});

it('男爵明确空选时保留结果、不发送身份', async () => {
  const { game, read, answer, own } = await session(base, ['baron', 'saint']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('baron');
    await answer([]);
    await death;
    const { groups, snapshot, log } = read();
    const cards = groups.find(item => item.label === '瘟疫医生')!.cards;
    expect(cards).toHaveLength(2);
    const view = render(<ActionCard host action={cards[1]!.action} snapshot={snapshot} send={vi.fn()} begin={vi.fn()} now={0} />);
    expect(view.container.textContent).toContain('本次没有人变为外来者');
    expect(log.join('')).toContain('本次无人换角');
    expect(own(2, 'D1')).toEqual([]);
  } finally { game.close(); }
});

it.each([1, 2])('第 %i 天男爵逐人换角，保留单一操作入口、两张卡和独立收信', async day => {
  const { game, read, next, answer, own } = await session(base, ['baron', 'saint', 'butler']);
  const send = vi.fn(() => true);
  const props = { host: true, send, begin: vi.fn(), now: 0 };
  try {
    for (let i = 1; i <= day; i++) {
      if (i > 1) await game.dispatch({ type: 'endDay' }, host);
      await game.dispatch({ type: 'enterNight' }, host);
      await game.dispatch({ type: 'enterDay' }, host);
    }
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('baron');
    await answer([2, 3]);
    await answer('saint');
    const pending = await next();
    const before = read();
    const group = before.groups.find(item => item.label === '瘟疫医生')!;
    expect(group.cards).toHaveLength(2);
    const action = group.cards[1]!.action;
    expect(action.decision?.id).toBe(pending.id);
    expect(action.eligibleRoles).toEqual(['Butler']);
    const view = render(<ActionCard {...props} action={action} snapshot={before.snapshot} />);
    expect(view.container.textContent).toContain('圣徒');
    expect(send).not.toHaveBeenCalled();
    const submit = view.getByRole('button', { name: '确认换角' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, roleIds: ['Butler'] });
    await answer('butler');
    await death;
    const { groups, snapshot, log } = read();
    const doctors = groups.filter(item => item.label === '瘟疫医生');
    expect(doctors).toHaveLength(1);
    expect(doctors[0]!.cards).toHaveLength(2);
    const result = doctors[0]!.cards[1]!;
    expect(result.id).toBe(group.cards[1]!.id);
    view.rerender(<ActionCard {...props} action={result.action} snapshot={snapshot} />);
    expect(view.getByLabelText('男爵换角').textContent).toMatch(/2号.*猎手.*圣徒.*3号.*士兵.*管家/);
    expect(view.getAllByText('新身份已送达')).toHaveLength(2);
    expect(view.queryByRole('button', { name: '确认换角' })).toBeNull();
    expect(own(2, 'D' + day)).toMatchObject([{ message: { type: 'identity', role: 'saint' } }]);
    expect(own(3, 'D' + day)).toMatchObject([{ message: { type: 'identity', role: 'butler' } }]);
    expect(own(4, 'D' + day)).toEqual([]);
    expect(log.filter(text => /男爵|圣徒|管家/.test(text))).toEqual([expect.stringMatching(/男爵.*2号.*猎手.*圣徒.*3号.*士兵.*管家/)]);
  } finally { game.close(); }
});

it.each([true, false])('小怪宝确定照看者后才添加邻座提线木偶，魔术师在场 %s', async magician => {
  const { game, answer, own, next, read } = await session(
    ['soldier', 'slayer', magician ? 'magician' : 'virgin', 'goblin', 'marionette'],
    ['lil-monsta', 'saint'], new Map([[5, { disguise: 'saint' }]]));
  try {
    expect(game.state.players[4]).toMatchObject({ role: 'saint', alignment: 'good' });
    const night = game.dispatch({ type: 'enterNight' }, host);
    expect((await next()).kind).toBe(magician ? 'storyteller' : 'choose');
    await answer([4]);
    if (!magician) {
      await next();
      expect(game.state.demonHolderSeat).toBeUndefined();
      await answer({ confirmed: true });
    }
    await next();
    expect(mapGameSnapshot(game.snapshot(host))!.decisions[0]?.candidates).toEqual([3, 5]);
    await answer([5]);
    await night;
    expect(game.state.demonHolderSeat).toBe(4);
    expect(game.state.players[4]).toMatchObject({ role: 'marionette', alignment: 'evil' });
    expect(own(5, 'N1')).toEqual([{ type: 'information', message: { type: 'identity', role: 'saint', alignment: 'good' } }]);
    expect(own(3, 'N1')).toEqual([]);
    expect(own(4, 'N1')).toMatchObject(magician ? [] : [{ type: 'selection', seats: [4] }]);
    const { log, groups } = read();
    expect(log.join('')).toMatch(magician ? /说书人指定4号.*照看小怪宝/ : /4号.*选定4号.*照看小怪宝/);
    expect(log.join('')).toMatch(/照看小怪宝.*5号.*变为邪恶的提线木偶.*认知身份仍为圣徒/);
    expect(log.join('')).not.toContain('相克影响了可选玩家');
    expect(groups.flatMap(group => group.cards).map(card => card.action.targets)).toContainEqual(['5']);
  } finally { game.close(); }
});

it.each(['lordoftyphon', 'legion', 'zombuul', 'pukka', 'leviathan'])('召唤 %s 的目标、时机、实际身份和个人回看', async role => {
  const { game, answer, own, read, summon } = await session(['summoner', 'soldier', 'slayer', 'virgin', 'mayor'],
    role === 'lordoftyphon' ? [role, 'leviathan', 'goblin', 'scarlet-woman']
      : role === 'leviathan' || role === 'pukka' ? ['pukka', 'leviathan'] : [role, 'leviathan']);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    if (role === 'zombuul') await game.dispatch({ type: 'storytellerKill', target: 2 }, host);
    await game.dispatch({ type: 'endDay' }, host);
    let night = game.dispatch({ type: 'enterNight' }, host);
    if (role === 'pukka') {
      await answer('pukka');
      await answer([2]);
      await answer({ confirmed: true });
    } else {
      if (role === 'leviathan') await answer(null);
      await night;
      await game.dispatch({ type: 'enterDay' }, host);
      await game.dispatch({ type: 'endDay' }, host);
      night = game.dispatch({ type: 'enterNight' }, host);
      await summon(2, role);
    }
    if (role === 'lordoftyphon') await answer('goblin');
    if (role === 'legion') await answer([]);
    else if (role !== 'leviathan') {
      await answer([4]);
      await answer({ confirmed: true });
    }
    await night;
    const phase = role === 'pukka' ? 'N2' : 'N3';
    expect(own(2, phase)?.[0]).toMatchObject({ message: { type: 'identity', role, alignment: 'evil' } });
    expect(own(5, phase)).toEqual([]);
    const { log, groups } = read();
    expect(log.join('')).toMatch(/召唤师.*选择让2号.*成为/);
    expect(groups.some(group => group.label === '召唤师')).toBe(true);
    if (role === 'pukka') {
      expect(log.join('')).toContain('提前成为普卡');
      expect(own(2, phase)?.[1]).toMatchObject({ seats: [4] });
    } else if (role === 'leviathan') {
      expect(log.join('')).toContain('保留第三夜的召唤机会');
      expect(own(2, 'N2')).toEqual([]);
    } else if (role === 'zombuul') {
      expect(log.join('')).toContain('视为已死亡一次');
      expect(log.join('')).not.toContain('复活了');
      expect(mapGameSnapshot(game.snapshot({ kind: 'player', seat: 5 }))!.players[1]!.alive).toBe(false);
      expect(game.state.players[1]!.alive).toBe(true);
    } else if (role === 'legion') {
      expect(own(1, phase)?.at(-1)).toMatchObject({ message: { type: 'identity', role: 'legion' } });
      expect(game.state.players.filter(p => p.alignment === 'evil').map(p => p.role)).toEqual(['legion', 'legion']);
    } else {
      expect(own(3, phase)).toMatchObject([{ message: { type: 'identity', role: 'goblin', alignment: 'evil' } }]);
      expect(own(1, phase)).toMatchObject([{ seats: [2] }, { roles: ['lordoftyphon'] }]);
      expect(log.join('')).toMatch(/3号.*变为哥布林/);
    }
  } finally { game.close(); }
});

it('召唤师创造恶魔后才加入邻座提线木偶，只有恶魔获知邻座真身', async () => {
  const { game, answer, own, read, summon } = await session(
    ['marionette', 'soldier', 'slayer', 'virgin', 'summoner', 'mayor', 'pacifist', 'fool', 'artist', 'tealady'],
    ['leviathan', 'saint'], new Map([[1, { disguise: 'saint' }]]));
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    await answer(true);
    await first;
    for (const type of ['enterDay', 'endDay', 'enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    expect(game.state.players.some(player => player.role === 'marionette')).toBe(false);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await summon(3, 'leviathan');
    await answer([2]);
    await night;
    expect(game.state.players[1]).toMatchObject({ role: 'marionette', alignment: 'evil' });
    expect(own(2, 'N3')).toMatchObject([{ message: { type: 'identity', role: 'soldier', alignment: 'good' } }]);
    expect(own(3, 'N3')).toMatchObject([{ message: { type: 'identity', role: 'leviathan' } },
      { message: { type: 'playerRole', player: { seat: 2 }, role: 'marionette' } }]);
    expect(own(5, 'N3')).toMatchObject([{ seats: [3] }, { roles: ['leviathan'] }]);
    expect(own(1, 'N3')).toEqual([]);
    expect(read().log.join('')).toMatch(/3号.*变为利维坦.*2号.*认知身份仍为士兵.*3号.*得知2号 玩家 2是提线木偶/);
  } finally { game.close(); }
});

it.each([true, false])('小怪宝依次私问，只有说书人可回看完整顺序，第二人接手 %s', async accepts => {
  const { game, read, answer, own } = await session(['soldier', 'slayer', 'poppygrower', 'goblin', 'scarlet-woman'], ['lil-monsta']);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer('no');
    await answer(accepts ? 'yes' : 'no');
    if (accepts) await answer({ confirmed: true });
    else await answer([4]);
    await night;
    const { log } = read();
    expect(log.filter(text => text.includes('小怪宝'))).toEqual([expect.stringMatching(accepts
      ? /4号.*拒绝.*5号.*接手照看小怪宝/ : /4号.*拒绝.*5号.*拒绝.*说书人指定4号.*照看小怪宝/)]);
    expect(game.state.demonHolderSeat).toBe(accepts ? 5 : 4);
    expect(own(4, 'N1')).toEqual([{ type: 'statement', text: '否' }]);
    expect(own(5, 'N1')).toEqual([{ type: 'statement', text: accepts ? '是' : '否' }]);
  } finally { game.close(); }
});

it('暴乱每夜排除上次选择，第三夜转化爪牙，最后一名暴乱死亡时立即停止提名', async () => {
  const { game, next, answer, own, read } = await session(['slayer', 'artist', 'farmer', 'goblin', 'riot'], []);
  try {
    for (const type of ['enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    for (const seat of [1, 2]) {
      const night = game.dispatch({ type: 'enterNight' }, host);
      await next();
      const candidates = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.candidates;
      if (seat === 2) expect(candidates).not.toContain(1);
      expect(candidates).toContain(seat);
      await answer([seat]);
      await answer({ confirmed: true });
      await night;
      await game.dispatch({ type: 'enterDay' }, host);
      if (seat === 1) await game.dispatch({ type: 'endDay' }, host);
    }
    expect(own(4, 'N3')).toMatchObject([{ message: { type: 'identity', role: 'riot' } }]);
    expect(own(1, 'N3')).toEqual([]);
    await game.dispatch({ type: 'nominations' }, host);
    const chain = game.dispatch({ type: 'nominate', nominee: 4 }, { kind: 'player', seat: 1 });
    await answer({ confirmed: true });
    expect((await next()).ownerSeat).toBe(4);
    await answer([2]);
    expect((await next()).ownerSeat).toBe(2);
    await answer([5]);
    await chain;
    expect(game.state.players.filter(p => p.alive).map(p => p.seat)).toEqual([1, 3]);
    expect(read().log.join('')).toContain('善良阵营获胜');
  } finally { game.close(); }
});

it('第三天无人提名或倒数结束，暴乱由说书人接手且只结算一次', async () => {
  const { game, next, answer, read } = await session(['slayer', 'artist', 'soldier', 'goblin', 'riot'], []);
  try {
    for (let day = 1; day <= 3; day++) {
      for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
      if (day < 3) await game.dispatch({ type: 'endDay' }, host);
    }
    const chain = game.dispatch({ type: 'endDay' }, host);
    await answer([1]);
    const decision = await next();
    expect(decision.group).toMatchObject({ timeoutMs: 3000, seats: [1] });
    await game.dispatch({ type: 'groupChoiceClock', groupId: decision.group!.id, freeze: true }, host);
    expect((await next()).kind).toBe('storyteller');
    await answer([2]);
    await answer([3]);
    await chain;
    expect(game.state.players.filter(p => p.alive).map(p => p.seat)).toEqual([4, 5]);
    expect(read().log.filter(text => text.includes('邪恶阵营获胜'))).toHaveLength(1);
  } finally { game.close(); }
});
