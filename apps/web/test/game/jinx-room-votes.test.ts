import { expect, it } from 'vitest';
import { host, session } from './jinx-room-fixture';

type Room = Awaited<ReturnType<typeof session>>;
const yes = { confirmed: true };

async function ballot({ game, answer }: Room, nominee: number, voters: number[], rulings: unknown[] = []) {
  await game.dispatch({ type: 'nominations' }, host);
  const nomination = game.dispatch({ type: 'nominate', nominee }, { kind: 'player', seat: 4 });
  await answer(yes);
  await nomination;
  const voting = game.dispatch({ type: 'startVote' }, host);
  await expect.poll(() => game.snapshot(host).voting?.id, { interval: 5 }).toBeTruthy();
  const id = game.snapshot(host).voting!.id;
  for (const { seat } of game.state.players) game.setVote(seat, id, voters.includes(seat), false);
  for (let i = 0; i < game.state.players.length; i++) game.advanceVote(id);
  for (const ruling of rulings) await answer(ruling);
  await voting;
  await game.dispatch({ type: 'endNominations' }, host);
}

it('军团分组互认，只收到本组与未隐藏的善良名单', async () => {
  const { game, read, answer, own } = await session(['magician', 'legion', 'legion', 'legion', 'soldier'], []);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([2, 3]);
    await night;
    for (const seat of [2, 3, 4]) {
      expect(own(seat, 'N1')).toMatchObject([
        { message: { type: 'teamRecognition', groupRole: 'legion', demons: seat === 4 ? [{ seat }] : [{ seat: 2 }, { seat: 3 }] } },
        { message: { type: 'alignmentPlayers', players: [{ seat: 5 }] } },
      ]);
    }
    expect(own(1, 'N1')).toEqual([]);
    expect(read().log.join('')).toMatch(/同组互认.*单独醒来.*善良玩家名单.*5号/);
  } finally { game.close(); }
});

it.each([true, false])('传教士确认后再裁定是否告知所选军团的座位，告知 %s', async reveal => {
  const { game, answer, own, next } = await session(['preacher', 'legion', 'legion', 'legion', 'soldier'], []);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([2]);
    await answer(yes);
    expect((await next()).question).toMatchObject({ prompt: expect.stringContaining('2号是军团') });
    expect(own(1, 'N1')).toHaveLength(1);
    await answer(reveal);
    await night;
    expect(own(1, 'N1')).toHaveLength(reveal ? 2 : 1);
    if (reveal) expect(own(1, 'N1')?.at(-1)).toMatchObject({ message: { type: 'playerRole', player: { seat: 2 }, role: 'legion' } });
    expect(own(2, 'N1')).toEqual([]);
  } finally { game.close(); }
});

it.each(['preacher', 'courtier'])('%s 使召唤师失能时只记一次接管，第三夜由说书人指定目标和角色', async role => {
  const { game, read, own, answer } = await session([role, 'summoner', 'soldier', 'virgin', 'slayer'], ['imp', 'vortox']);
  try {
    for (let n = 1; n <= 3; n++) {
      const night = game.dispatch({ type: 'enterNight' }, host);
      if (n === 3) { await answer([3]); await answer('imp'); }
      if (role === 'preacher' || n === 1) {
        await answer(role === 'preacher' ? [n + 1] : 'summoner');
        await answer(yes);
      }
      if (n === 3) { await answer([4]); await answer(yes); }
      await night;
      if (n < 3) for (const type of ['enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    }
    expect(read().log.filter(text => text.includes('暂时代行'))).toHaveLength(1);
    expect(read().log.join('')).toMatch(/说书人代行召唤师能力.*3号.*成为小恶魔/);
    expect(own(2, 'N3')).toEqual([]);
    expect(own(3, 'N3')?.[0]).toMatchObject({ message: { type: 'identity', role: 'imp' } });
  } finally { game.close(); }
});

it.each(['psychopath', 'vizier'])('%s 照看小怪宝时处决致死，只有红唇女郎收到永久接手通知', async role => {
  const room = await session(['magician', role, 'soldier', 'slayer', 'scarlet-woman'], ['lil-monsta']);
  const { game, answer, own, read } = room;
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([2]);
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    await ballot(room, 2, [1, 2, 3, 4, 5], role === 'vizier' ? [[]] : []);
    await game.dispatch({ type: 'execute' }, host);
    expect(game.state.players[1]?.alive).toBe(false);
    expect(game.state.demonHolderSeat).toBe(5);
    expect(own(5, 'D1')).toMatchObject([{ message: { type: 'permanentCaretaker' } }]);
    for (const seat of [1, 2, 3, 4]) expect(JSON.stringify(own(seat, 'D1'))).not.toContain('permanentCaretaker');
    expect(read().log.join('')).toMatch(/5号.*接手小怪宝/);
    await game.dispatch({ type: 'endDay' }, host);
    const next = game.dispatch({ type: 'enterNight' }, host);
    await answer([]);
    await next;
    expect(game.state.demonHolderSeat).toBe(5);
  } finally { game.close(); }
});

it.each(['live', 'die'])('主谋延后哈迪寂亚胜负判定，第三名善良玩家选择 %s', async last => {
  const room = await session(['mastermind', 'alhadikhia', 'soldier', 'slayer', 'virgin'], []);
  const { game, answer, read } = room;
  try {
    for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
    await ballot(room, 2, [1, 2, 3, 4, 5]);
    await game.dispatch({ type: 'execute' }, host);
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    for (const step of [[3, 4, 5], yes, 'live', 'live', last]) await answer(step);
    await night;
    const entries = game.journalPage({ kind: 'player', seat: 3 }, { afterOffset: 0, epoch: 'initial', limit: 500 }).entries;
    expect(entries.some(({ event }) => event.type === 'group-choice.resolved' && event.seat === 5)).toBe(false);
    await game.dispatch({ type: 'enterDay' }, host);
    const log = read().log;
    expect(log.filter(row => row.includes('主谋能力生效'))).toHaveLength(1);
    expect(log.join('')).toContain(last === 'live' ? '邪恶阵营获胜' : '善良阵营获胜');
  } finally { game.close(); }
});

it.each(['vizier', 'legion'])('只有狂热者和邪恶玩家举手时，%s 可将狂热者视为邪恶', async partner => {
  const room = await session(partner === 'vizier' ? ['zealot', partner, 'soldier', 'slayer', 'imp', 'virgin']
    : ['zealot', partner, partner, partner, 'soldier'], []);
  const { game, read, own } = room;
  try {
    for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
    await ballot(room, 2, [1, 2], [{ role: 'zealot', team: 'outsider', alignment: 'evil' }]);
    expect(read().log.join('')).toMatch(/本次投票中.*1.*视为邪恶/);
    expect(game.state.players[0]?.alignment).toBe('good');
    expect(own(1, 'D1')).toEqual([]);
  } finally { game.close(); }
});

it('处决狂热者后只有食人族得知新投票义务，下一次处决后失效', async () => {
  const room = await session(['cannibal', 'zealot', 'soldier', 'slayer', 'goblin', 'imp'], []);
  const { game, read, own, answer } = room;
  const { knownExtraAbilities } = await import('../../src/features/game/adapter/knownExtraAbilities');
  const known = () => knownExtraAbilities(game.journalPage({ kind: 'player', seat: 1 },
    { afterOffset: 0, epoch: 'initial', limit: 500 }).entries, 1, 'cannibal');
  try {
    for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
    await ballot(room, 2, [1, 2, 3, 4, 5]);
    await game.dispatch({ type: 'execute' }, host);
    expect(own(1, 'D1')).toMatchObject([{ message: { type: 'abilityGrant', role: 'zealot' } }]);
    expect(known()).toEqual(['zealot']);
    expect(own(3, 'D1')).toEqual([]);
    expect(read().log.join('')).toContain('狂热者');
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([3]);
    await answer(yes);
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    await ballot(room, 3, [1, 3, 4, 5]);
    await game.dispatch({ type: 'execute' }, host);
    expect(known()).toEqual([]);
  } finally { game.close(); }
});
