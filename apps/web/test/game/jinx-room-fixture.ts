import { expect } from 'vitest';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '../../../../packages/room/src/game-session';
import { createOfficialRegistry } from '../../../../packages/characters/src/registry';
import { createTestRandom } from '../../../../packages/room/test/test-kit';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
import { projectSnapshot } from '../../src/features/game/adapter/projectSnapshot';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../../src/features/game/actions/storytellerTimeline';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { networkSnapshot, room } from '../fixtures/snapshots';

export const host = { kind: 'storyteller' } as const;

export async function session(roles: string[], extra: string[], setupChoices?: Map<number, { disguise: string } | { ability: string }>, owner?: AccountId, now?: () => number) {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'jinx' as GameId,
    ...(now ? { now } : {}),
    ...(owner ? { members: [{ accountId: owner, seat: 1 }] } : {}),
    registry: createOfficialRegistry(), random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const seats = roles.map((role, index) => ({ seat: index + 1, role }));
  await game.start({ gameId: game.gameId, script: { roles: [...new Set([...roles, ...extra])], minPlayers: 5, maxPlayers: 15 },
    seats, ...(setupChoices ? { setupChoices } : {}), options: { spectatorVisibility: 'public' } });
  function read() {
    const entries = [...game.journalPage(host, { afterOffset: 0, epoch: 'initial', limit: 500 }).entries];
    const latest = { ...networkSnapshot(), game: mapGameSnapshot(game.snapshot(host)) };
    const snapshot = projectSnapshot({ latest, room, local: undefined, isStoryteller: true, selfSeat: undefined,
      uiRole: id => id ? journalRoleId(id) : '', drafts: { notices: {}, noticeVersions: {}, information: {}, bluffs: {} },
      submitted: new Set(), accepted: new Set(), journal: { entries, epoch: 'initial' },
      connectionState: 'connected', busy: false, error: undefined, now: () => 1000 });
    if (!('queue' in snapshot)) throw new Error('Missing storyteller queue');
    const timeline = composeStorytellerTimeline(snapshot.queue, snapshot.seats);
    const groups = storytellerTimelineGroups(timeline, snapshot.seats, snapshot.secretSeats);
    const log = summarizeJournal(entries, { storyteller: true, seatNames: new Map(seats.map(({ seat }) => [seat, '玩家 ' + seat])) }).map(row => row.text);
    return { snapshot, groups, log };
  }
  async function next() {
    await expect.poll(() => game.pending.length, { interval: 5 }).toBe(1);
    return game.pending[0]!;
  }
  async function answer(value: unknown) {
    const task = await next();
    game.answer(task.id, value, task.kind === 'storyteller');
  }
  async function summon(seat: number, role: string) {
    await next();
    if (mapGameSnapshot(game.snapshot(host))!.decisions[0]?.roles?.length) {
      await answer({ seats: [seat], role });
    } else {
      await answer([seat]);
      await answer(role);
    }
    await answer({ confirmed: true });
  }
  const own = (seat: number, phase: string) => mapGameSnapshot(game.snapshot({ kind: 'player', seat }))!
    .actionCards?.filter(card => card.phaseKey === phase).map(card => card.content);
  return { game, read, next, answer, own, summon };
}
