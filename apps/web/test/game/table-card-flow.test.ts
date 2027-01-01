// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { createDayBus, journalEntriesFor, runNight, submitPublicClaim, type GameId, type RoomId } from '@ticktale/core';
import { createGameSession } from '../../../../packages/room/src/game-session';
import { createCharacterRegistry } from '../../../../packages/characters/src/registry';
import { day, table } from '../../../../packages/characters/test/huadeng-host';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
import { projectActionCards } from '../../src/features/game/adapter/projectActionCards';
import { projectSnapshot } from '../../src/features/game/adapter/projectSnapshot';
import { composeStorytellerTimeline } from '../../src/features/game/actions/storytellerTimeline';
import { roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { networkSnapshot, playerSnapshot, room } from '../fixtures/snapshots';

afterEach(cleanup);

const uiRole = (id?: string) => id ? journalRoleId(id) : '';
const seatNames = new Map([[1, '青禾'], [2, '松月'], [5, '阿宁']]);

it('麒麟和革命者的设置只供说书人回看，提示与咖啡师效果分别递交给指定收件人', async () => {
  const host = { kind: 'storyteller' } as const;
  const game = createGameSession({ roomId: '731204' as RoomId, gameId: 'private' as GameId,
    registry: createCharacterRegistry(createTestRegistry().all()), random: createTestRandom(),
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  let night: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 15 },
      seats: roles.map((role, i) => ({ role, seat: i + 1 })), table: {
        travelers: [{ seat: 6, role: 'barista', alignment: 'good' }], order: [1, 6, 2, 3, 4, 5], fabled: ['qilin', 'revolutionary'] },
      options: { spectatorVisibility: 'public' } });
    night = game.dispatch({ type: 'enterNight' }, host);
    const condition = '秘密条件甲';
    const gift = '私密提示乙';
    const reply = async (answer: unknown) => {
      await expect.poll(() => game.pending.length, { interval: 5 }).toBe(1);
      game.answer(game.pending[0]!.id, answer, true);
    };
    await reply([1]);
    await reply(true);
    await reply(condition);
    await reply([1]);
    await reply([1]);
    await reply('imp');
    await reply('evil');
    await night;
    night = game.dispatch({ type: 'enterDay' }, host);
    await reply([2]);
    await reply(gift);
    await night;
    const page = { afterOffset: 0, epoch: 'initial', limit: 500 };
    const view = (seat: number) => {
      const viewer = { kind: 'player', seat } as const;
      return JSON.stringify([mapGameSnapshot(game.snapshot(viewer)), game.journalPage(viewer, page).entries]);
    };
    const dto = mapGameSnapshot(game.snapshot(host))!;
    const cards = projectActionCards(dto, 'storyteller', () => { throw new Error('本步已结算'); },
      uiRole, String, new Set(), new Set());
    const pair = cards.filter(card => card.roleId === 'revolutionary' && card.decisionType === 'choosePlayer');
    expect(pair.map(card => roleReadOnlyPrompt(card, 'storyteller'))).toEqual([
      expect.stringContaining('起点'), expect.stringContaining('异常登记'),
    ]);
    const registration = cards.find(card => card.decisionType === 'chooseAlignment')!;
    expect(registration.content).toEqual({ type: 'statement', text: '邪恶阵营' });
    expect(roleReadOnlyPrompt(registration, 'storyteller')).toContain('异常登记');
    expect(view(1)).not.toContain('"type":"alignment"');
    const effect = cards.find(card => card.decisionType === 'booleanRuling' && card.roleId === 'barista');
    expect(effect?.content).toMatchObject({ type: 'statement', text: '清醒健康且信息正确' });
    const review = cards.filter(card => card.decisionType === 'textInput').map(card => roleReadOnlyPrompt(card, 'storyteller'));
    expect(review).toEqual([expect.stringContaining(condition), expect.stringContaining(gift)]);
    expect(view(1)).not.toContain('清醒健康且信息正确');
    expect(view(1)).toContain('保持清醒健康');
    expect(view(1)).not.toContain(gift);
    expect(view(2)).toContain(gift);
    expect(view(2)).not.toContain('保持清醒健康');
    for (const seat of [1, 2, 3, 6]) expect(view(seat)).not.toContain(condition);
    expect(view(3)).not.toMatch(/私密提示乙|保持清醒健康/);
  } finally {
    game.close();
    await night?.catch(() => {});
  }
});

it('真实首夜的票权目标进入说书人回看，邪恶旅行者只收到恶魔信息', async () => {
  const host = { kind: 'storyteller' } as const;
  const game = createGameSession({ roomId: '731204' as RoomId, gameId: 'visitor' as GameId,
    registry: createCharacterRegistry(createTestRegistry().all()), random: createTestRandom(),
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const travelers = [{ seat: 6, role: 'bureaucrat', alignment: 'good' as const },
    { seat: 7, role: 'thief', alignment: 'evil' as const }];
  const order = [1, 6, 2, 3, 4, 5, 7];
  const next = async () => {
    await expect.poll(() => game.pending.length, { interval: 5 }).toBe(1);
    return game.pending[0]!.id;
  };
  let night: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 15 },
      seats: roles.map((role, i) => ({ role, seat: i + 1 })), table: { travelers, order, fabled: [] },
      options: { spectatorVisibility: 'public' } });
    night = game.dispatch({ type: 'enterNight' }, host);
    for (const target of [7, 6]) {
      game.answer(await next(), [target]);
      game.answer(await next(), { confirmed: true }, true);
    }
    await night;
    const page = { afterOffset: 0, epoch: 'initial', limit: 500 };
    const entries = [...game.journalPage(host, page).entries];
    const latest = { ...networkSnapshot(), game: mapGameSnapshot(game.snapshot(host)) };
    latest.room.seatCount = 5;
    latest.room.status = 'playing';
    latest.room.extras = { order, travelers: travelers.map(t => ({ ...t, id: 'visitor-' + t.seat,
      name: '玩家' + t.seat, accountId: 'p' + t.seat })), fabled: [], canManage: true };
    const snapshot = projectSnapshot({ latest, room, local: undefined, isStoryteller: true, selfSeat: undefined,
      uiRole, drafts: { notices: {}, noticeVersions: {}, information: {}, bluffs: {} },
      submitted: new Set(), accepted: new Set(), journal: { entries, epoch: 'initial' },
      connectionState: 'connected', busy: false, error: undefined, now: () => 1000 });
    if (!('queue' in snapshot)) throw new Error('Missing storyteller queue');
    const cards = composeStorytellerTimeline(snapshot.queue, snapshot.seats).map(row => row.action);
    const review = cards.map(card => roleReadOnlyPrompt(card, 'storyteller', snapshot));
    expect(review).toEqual(expect.arrayContaining([expect.stringContaining('三倍'), expect.stringContaining('负票')]));
    const vote = cards.find(card => card.roleId === 'bureaucrat')!;
    const rendered = render(createElement(ActionCard, { action: vote, snapshot,
      host: true, begin: () => {}, send: () => true, now: 0 }));
    expect(rendered.container.textContent).toMatch(/三倍.*7号/);
    expect(rendered.container.textContent).not.toContain('请确认');
    const read = (seat: number) => {
      const viewer = { kind: 'player', seat } as const;
      const dto = mapGameSnapshot(game.snapshot(viewer))!;
      const actions = projectActionCards(dto, 'player', () => { throw new Error('本步已结算'); },
        uiRole, String, new Set(), new Set());
      const log = summarizeJournal([...game.journalPage(viewer, page).entries], { selfSeat: seat, storyteller: false, seatNames });
      return { notice: actions.find(action => action.information?.messageType === 'teamRecognition'),
        log: log.map(row => row.text).join('') };
    };
    expect(read(6).notice).toBeUndefined();
    const evil = read(7);
    expect(evil.notice?.information?.recognition).toMatchObject({ demonOnly: true });
    expect(roleReadOnlyPrompt(evil.notice!, 'player')).not.toMatch(/爪牙|互认/);
    const own = render(createElement(ActionCard, { action: evil.notice!, snapshot: playerSnapshot({ selfSeatId: '7' }),
      host: false, begin: () => {}, send: () => true, now: 0 }));
    expect(own.container.textContent).toContain('恶魔');
    expect(own.container.textContent).not.toMatch(/爪牙|互认/);
    expect(own.container.querySelector('button[type="submit"]')).toBeNull();
    expect(evil.log).toContain('恶魔是5号 阿宁');
    expect(evil.log).not.toMatch(/爪牙|互认/);
  } finally {
    game.close();
    await night?.catch(() => {});
  }
});

it.each(['harlot', 'barista'])('%s 的实收提示只有收件人与说书人可读', async role => {
  const host = table([role, 'chef', 'baron', 'imp'], [[2], role === 'harlot' ? 'no' : true], 2);
  await host.act(1);
  const journal = host.state.journal;
  const log = (seat?: number) => summarizeJournal([...journalEntriesFor(journal, seat
    ? { kind: 'player', seat } : { kind: 'storyteller' })],
  { storyteller: !seat, selfSeat: seat, seatNames }).map(row => row.text).join('');
  const copy = role === 'harlot' ? '拒绝了' : '保持清醒健康';
  const self = log(role === 'harlot' ? 1 : 2);
  expect(self).toContain(copy);
  expect(log()).toContain(copy);
  expect(log(3)).not.toContain(copy);
  expect(JSON.stringify(journalEntriesFor(journal, { kind: 'spectator', fullTruth: false }))).not.toContain(copy);
  expect(log()).not.toMatch(/。。|让你|你的拜访/);
  if (role === 'harlot') {
    expect(log().match(/拒绝/g)).toHaveLength(1);
    expect(self).toContain('2号 松月');
  }
  expect(self).not.toContain('。。');
});

it('骗人精的裁定只进说书人记录，玩家日志保留实收值', async () => {
  const host = table(['empath', 'soldier', 'baron', 'imp'], [true, { type: 'evilNeighborCount', count: 0 }], 1);
  host.state.fabled = ['fibbin'];
  await host.act(1);
  const journal = host.state.journal;
  const self = journalEntriesFor(journal, { kind: 'player', seat: 1 });
  const own = summarizeJournal([...self], { selfSeat: 1, seatNames }).map(row => row.text).join('');
  const truth = summarizeJournal([...journal.entries], { storyteller: true, seatNames }).map(row => row.text).join('');
  expect(own).toContain('相邻的存活玩家中没有邪恶玩家');
  expect(own + JSON.stringify(self)).not.toMatch(/骗人精|fibbin|错误信息|本次能力失效/);
  expect(truth).toContain('骗人精');
});

it('公爵夫人三份递送单独回看，访客看不到真实数字、指定对象或他人回执', async () => {
  const incorrect = { type: 'tableNotice', text: '公爵夫人的三名访客中有 2 名邪恶玩家。' };
  const host = table(['chef', 'soldier', 'baron', 'saint'], [[3], incorrect], 1);
  const { state, registry, factory } = host;
  state.fabled = ['duchess'];
  day(host, 1);
  const bus = createDayBus(state, { registry, ...factory });
  for (const player of [1, 2, 3]) await submitPublicClaim(state,
    { player, claim: { type: 'custom', tag: 'duchess' } }, { bus, registry });
  state.phase = 'night';
  await runNight(state, { registry, buildContext: request => factory.buildNightContext(request) });
  for (const seat of [1, 2, 3, 4]) {
    const entries = journalEntriesFor(state.journal, { kind: 'player', seat });
    const log = summarizeJournal([...entries], { selfSeat: seat, seatNames }).map(row => row.text).join('');
    expect(log).toContain('拜访了公爵夫人');
    expect(log).not.toMatch(/duchess|指定|错误|真实|。。/);
    if (seat === 4) expect(log).not.toContain('名邪恶玩家');
    else {
      expect(log).toContain((seat === 3 ? '2' : '1') + ' 名邪恶玩家');
      expect(log).not.toContain((seat === 3 ? '1' : '2') + ' 名邪恶玩家');
    }
  }
});
