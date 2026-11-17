import { expect, it } from 'vitest';
import { journalCategory, type JournalAudience, type JournalEntry, type JournalEvent } from '@ticktale/core';
import type { PlayerContext } from '@ticktale/llm';
import type { AccountProfileDto, SnapshotDto } from '@ticktale/protocol';
import { createRoomAiPlayers } from '../src/application/services/room-ai-players.js';

const bot: AccountProfileDto = { id: 'bot', username: 'bot', displayName: '青', email: 'bot@test.invalid', avatar: null,
  createdAt: 1, recordsVisibility: 'private', role: 'user' };

function entry(seq: number, event: JournalEvent, audience: JournalAudience): JournalEntry {
  return { id: `event-${seq}`, seq, day: 0, phase: 'night', category: journalCategory(event), audience, event };
}

async function votingContext(): Promise<PlayerContext> {
  const entries = [
    entry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'fortune-teller', channel: 'ability',
      actualMessage: { type: 'demonAmongTwo', yes: true, players: [{ seat: 2 }, { seat: 3 }] } }, { kind: 'seat', seat: 1 }),
    entry(2, { type: 'public.claim', seat: 3, claim: { type: 'statement', text: '我是镇长' } }, { kind: 'public' }),
    entry(3, { type: 'information.received', recipientSeat: 2, channel: 'ability',
      actualMessage: { type: 'demonBluffs', bluffs: ['other-seat-secret'] } }, { kind: 'seat', seat: 2 }),
    entry(4, { type: 'identity.changed', seat: 1, before: 'hidden-role', after: 'drunk' }, { kind: 'truth' }),
  ];
  const members = [bot.id, 'two', 'three', 'four', 'five'].map((accountId, index) =>
    ({ accountId, displayName: accountId, seat: index + 1, joinedAt: 1 }));
  const snapshot: SnapshotDto = {
    serverTime: 1, room: { id: '123456', title: 'test', status: 'playing', hostId: 'two', storyteller: { kind: 'ai' },
      seatCount: 5, memberLimit: 12, spectatorVisibility: 'public', members, version: 1, createdAt: 1, updatedAt: 1 },
    setup: { deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, seatCount: 5,
      script: { id: 'test', name: '测试', minPlayers: 5, maxPlayers: 15, roles: ['fortune-teller', 'scarlet-woman', 'imp'] },
      readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true, assignmentValid: true, canStart: false } },
    roles: [], game: { id: 'game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, dayStage: 'vote',
      players: members.map(({ seat }) => ({ seat, alive: seat !== 1, ...(seat === 1 ? { deadVoteAvailable: true } : {}) })),
      self: { seat: 1, role: 'fortune-teller', alignment: 'good' }, decisions: [], journalEpoch: 'game-1', journalHead: entries.length,
      actions: [{ id: 'own-choice', actorSeat: 1, night: 1, roleId: 'fortune-teller', state: 'received', targets: [2, 3],
        roleTargets: [], results: ['storyteller-reference-secret'] },
        { id: 'timeout', actorSeat: 1, night: 2, roleId: 'fortune-teller', state: 'completed', targets: [], roleTargets: [] }],
      verdict: null, executionResolved: false, pendingExecution: 2,
      nominations: [{ nominator: 3, nominee: 2, votes: 3, result: 'passed' }],
      voting: { id: 'vote', order: [5, 1, 2, 3, 4], cursor: 1, nominator: 2, nominee: 4, deadline: 10000, threshold: 2,
        ballots: [{ seat: 5, raised: true, counted: true }, { seat: 1, raised: false }, { seat: 3, raised: true }] } },
  };
  let context: PlayerContext | undefined;
  const controller = createRoomAiPlayers({ roomId: snapshot.room.id, players: [bot], now: () => 1,
    application: { snapshot: async () => snapshot, request: async () => ({ entries, epoch: 'game-1', head: entries.length, hasMore: false }),
      subscribe: () => () => {}, subscribeChatEvents: () => () => {}, subscribeAccountEvents: () => () => {},
      subscribeFailures: () => () => {}, resolveSession: async () => undefined },
    player: { speak: async (input, opportunity) => ({ gameId: input.gameId, playerId: bot.id, requestId: opportunity.id, intent: { kind: 'silent' } }),
      decide: async (input, question) => { context = input; return { gameId: input.gameId, playerId: bot.id, requestId: question.id,
        intent: { kind: 'vote', raised: false, useDeadVote: false } }; } },
  });
  try { await controller.tick(); } finally { controller.dispose(); }
  expect(context).toBeDefined();
  return context!;
}

it('gives the perceived role and other script possibilities their public ability text', async () => {
  const context = await votingContext();
  expect(context.self).toEqual({ role: 'fortune-teller', alignment: 'good' });
  expect(context.scriptRoles?.map(row => row.id)).toEqual(['fortune-teller', 'scarlet-woman', 'imp']);
  expect(context.scriptRoles).toContainEqual({ id: 'fortune-teller', name: '占卜师', ability: expect.stringMatching(/善良玩家.*视为恶魔/) });
  expect(context.scriptRoles).toContainEqual({ id: 'scarlet-woman', name: '红唇女郎', ability: expect.stringContaining('五名') });
});

it('distinguishes the actual private reading and its night from another player’s public claim', async () => {
  const context = await votingContext();
  expect(context.information?.find(row => row.id === 'event-1')?.text).toMatch(/第\s*1\s*夜.*占卜师.*2号.*3号.*有恶魔/);
  expect(context.publicFacts?.find(row => row.id === 'event-2')?.text).toMatch(/3号.*声明.*我是镇长/);
  expect(JSON.stringify(context)).not.toMatch(/other-seat-secret|hidden-role|"drunk"|storyteller-reference-secret/);
  expect(context.actions?.find(row => row.id === 'action:own-choice')).toMatchObject({ day: 0, phase: 'night', text: expect.stringMatching(/第1夜.*2号.*3号/) });
  expect(context.information?.some(row => /亡者票.*可用/.test(row.text))).toBe(true);
});

it('shows the vote threshold, standing execution, votes needed to replace it and the hands already counted', async () => {
  const current = (await votingContext()).publicFacts?.find(row => row.id === 'current-day')?.text;
  expect(current).toMatch(/门槛\s*2\s*票/);
  expect(current).toMatch(/待处决.*2号/);
  expect(current).toMatch(/4\s*票.*(?:取代|待处决)/);
  expect(current).toMatch(/已计入.*5号/);
  expect(current).toMatch(/尚未计入.*3号/);
});

it('does not turn a completed window with no recorded choice into an action taken by the player', async () => {
  const context = await votingContext();
  expect(context.actions?.some(row => row.id === 'action:timeout')).toBe(false);
});
