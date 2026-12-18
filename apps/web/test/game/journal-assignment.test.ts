import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '../../../../packages/room/src/game-session';
import { createOfficialRegistry } from '../../../../packages/characters/src/registry';
import { createTestRandom } from '../../../../packages/room/test/test-kit';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
import { projectSnapshot } from '../../src/features/game/adapter/projectSnapshot';
import { projectActionCards } from '../../src/features/game/adapter/projectActionCards';
import { composePlayerTimeline } from '../../src/features/game/actions/playerTimeline';
import { composeStorytellerTimeline } from '../../src/features/game/actions/storytellerTimeline';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { networkSnapshot, room } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

it.each([true, false])('keeps three assignments together from selection through review (one answer: %s)', async together => {
  const host = { kind: 'storyteller' } as const;
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'assignment' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['monk', 'fool', 'soldier', 'slayer', 'virgin', 'mayor', 'undertaker', 'ravenkeeper', 'sage', 'gossip', 'gambler', 'artist', 'seamstress', 'dreamer', 'kazali'];
  const script = [...roles, 'organgrinder', 'boomdandy', 'vizier', 'marionette', 'chef', 'knight', 'empath'];
  const seats = roles.map((role, index) => ({ seat: index + 1, role }));
  const reader = { storyteller: true, seatNames: new Map(seats.map(({ seat }) => [seat, '玩家 ' + seat])) };
  const start = game.start({ gameId: game.gameId, script: { roles: script, minPlayers: 5, maxPlayers: 15 },
    seats, options: { spectatorVisibility: 'public' } });
  let night: Promise<unknown> | undefined;
  const next = async () => {
    await expect.poll(() => game.pending.length, { interval: 5 }).toBe(1);
    return game.pending[0]!;
  };
  try {
    await start;
    night = game.dispatch({ type: 'enterNight' }, host);
    const answer = { seats: [3, 6, 12], roles: ['organgrinder', 'boomdandy', 'vizier'] };
    if (together) {
      const task = await next();
      const decision = mapGameSnapshot(game.snapshot({ kind: 'player', seat: 15 }))!.decisions[0]!;
      expect(decision.roleAssignments?.find(row => row.seat === 1)?.roles).toContain('marionette');
      expect(decision.roleAssignments?.find(row => row.seat === 3)?.roles).not.toContain('marionette');
      for (const invalid of [
        { ...answer, seats: [3, 6, 3] },
        { ...answer, roles: ['organgrinder'] },
        { ...answer, roles: ['boomdandy', 'boomdandy', 'vizier'] },
        { ...answer, roles: ['marionette', 'boomdandy', 'vizier'] },
      ]) expect(() => game.answer(task.id, invalid)).toThrow();
      expect(game.state.journal.entries.some(entry => entry.event.type === 'choice.made')).toBe(false);
      game.answer(task.id, answer);
      expect((await next()).kind).toBe('storyteller');
    } else {
      for (const step of [answer.seats, ...answer.roles]) game.answer((await next()).id, step);
    }
    game.answer((await next()).id, { confirmed: true }, true);
    await next();
    const page = { afterOffset: 0, epoch: 'initial', limit: 500 };
    const live = game.journalPage(host, page).entries;
    const latest = { ...networkSnapshot(), game: mapGameSnapshot(game.snapshot(host)) };
    const view = projectSnapshot({ latest, room, local: undefined, isStoryteller: true, selfSeat: undefined,
      uiRole: id => id ? journalRoleId(id) : '', drafts: { notices: {}, noticeVersions: {}, information: {}, bluffs: {} },
      submitted: new Set(), accepted: new Set(), journal: { entries: [...live], epoch: 'initial' },
      connectionState: 'connected', busy: false, error: undefined, now: () => 1000 });
    if (!('queue' in view)) throw new Error('Missing storyteller queue');
    const cards = composeStorytellerTimeline(view.queue, view.seats).filter(item => item.action.roleId === 'Kazali');
    const result = { targets: ['3', '6', '12'], assignmentRoles: ['Organgrinder', 'Boomdandy', 'Vizier'] };
    expect(cards.map(item => item.action)).toMatchObject([result]);
    const chooser = mapGameSnapshot(game.snapshot({ kind: 'player', seat: 15 }))!;
    const history = projectActionCards(chooser, 'player', () => { throw new Error('unexpected further choice'); },
      id => id ? journalRoleId(id) : '', String, new Set(), new Set());
    const own = composePlayerTimeline(history.map(action => ({ id: action.id, phaseKey: 'N1', action })));
    expect(own.filter(item => item.action?.choiceOperation === 'assign').map(item => item.action)).toMatchObject([result]);
    const seatRoles = new Map(game.state.players.map(({ seat, role }) => [seat, role]));
    const rows = summarizeJournal(live, { ...reader, seatRoles });
    expect(rows.map(row => row.text)).toEqual(['对局开始。', '所有玩家都获知了身份。',
      '15号 玩家 15（卡扎力）指定3号 玩家 3（街头风琴手）、6号 玩家 6（炸弹人）和12号 玩家 12（维齐尔）为爪牙。']);
    expect(rows[2]!.entries).toHaveLength(7);
    const review = summarizeJournal(game.state.journal.entries, { ...reader, seatRoles, settlement: true });
    expect(review.map(row => row.text).filter(text => /卡扎力|收到的身份/.test(text))).toEqual([
      '15号 玩家 15（卡扎力）指定爪牙，3号 玩家 3（士兵）变为街头风琴手，6号 玩家 6（镇长）变为炸弹人，12号 玩家 12（艺术家）变为维齐尔。',
    ]);
    const personal = (seat: number) => summarizeJournal(game.journalPage({ kind: 'player', seat }, page).entries,
      { selfSeat: seat, seatNames: reader.seatNames }).map(row => row.text);
    expect(personal(15).at(-1)).toBe('你指定3号 玩家 3为街头风琴手，6号 玩家 6为炸弹人，12号 玩家 12为维齐尔。');
    expect(personal(6).at(-1)).toContain('炸弹人');
    expect(personal(6).join('')).not.toMatch(/卡扎力|维齐尔|街头风琴手/);
  } finally {
    game.close();
    await Promise.allSettled([start, night]);
  }
});

it('uses selection order across retries, without folding a different identity or a later action', () => {
  const choose = (seq: number, targets: number[]) => journalEntry(seq, { type: 'choice.made', choiceOperation: 'assign',
    chooserSeat: 10, displayRole: 'kazali', choiceKind: 'player', selection: { seats: targets } }, { actionId: 'plan' });
  const role = (seq: number, choiceIndex: number, id: string) => journalEntry(seq, { type: 'choice.made', choiceOperation: 'assign',
    choiceIndex, choiceTotal: 2, chooserSeat: 10, displayRole: 'kazali', choiceKind: 'role', selection: { role: id } }, { actionId: 'plan' });
  const receipt = (seq: number, recipientSeat: number, id: string, actionId?: string) => journalEntry(seq, {
    type: 'information.received', recipientSeat, channel: 'setup', actualMessage: { type: 'identity', role: id, alignment: 'evil' },
  }, { actionId });
  const choices = [choose(1, [2, 3]), role(2, 1, 'spy'), choose(3, [8, 4]), role(4, 1, 'witch'), role(5, 2, 'poisoner')];
  const reader = { storyteller: true, seatNames: new Map([[10, '小满'], [8, '长安'], [4, '小白']]) };
  const rows = summarizeJournal([...choices, receipt(6, 4, 'poisoner'), receipt(7, 8, 'witch')], reader);
  expect(rows.map(row => row.text)).toEqual(['10号 小满（卡扎力）指定8号 长安（女巫）和4号 小白（投毒者）为爪牙。']);
  expect(rows[0]!.entries).toHaveLength(7);
  for (const other of [receipt(6, 8, 'spy'), receipt(6, 4, 'poisoner', 'other')])
    expect(summarizeJournal([...choices, other], reader)).toHaveLength(2);
});
