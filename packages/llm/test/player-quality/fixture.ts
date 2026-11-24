import type { Application, ChatEvent } from '../../../communication/src/ports.js';
import { journalCategory, type JournalEntry, type JournalEvent } from '@ticktale/core';
import type { AccountProfileDto, SnapshotDto } from '../../../protocol/src/index.js';
import type { LlmPlayer, PlayerContext, PlayerQuestion, PlayerSpeechOpportunity } from '../../src/player/types.js';
import type { PlayerSpeechTiming } from '../../src/player/speech-scheduler-types.js';
import { troubleBrewingCatalogue } from '../../../characters/src/trouble-brewing-catalogue.js';

export interface QualityCase {
  id: string; pairId: string; observerSeat: number;
  publicEvents: { seat: number; body: string }[]; ownEvents: { seat: number; body: string }[];
  task: 'speak' | 'vote' | 'nominate'; reverseCandidates?: boolean;
  aliveSeats?: number[];
  ownReadingCount?: number;
  rubric: string[]; reviewerTruth: string;
}
export type ControllerFactory = (options: {
  application: Application; roomId: string; players: AccountProfileDto[]; player: LlmPlayer; now: () => number; random?: () => number; timing?: PlayerSpeechTiming;
}) => { tick(): Promise<void>; dispose(): void };
const roles = ['chef', 'saint', 'investigator', 'poisoner', 'mayor', 'empath', 'soldier', 'imp'];
const profile = (seat: number): AccountProfileDto => ({ id: `seat-${seat}`, username: `seat-${seat}`, displayName: `${seat}号`,
  email: `${seat}@synthetic.invalid`, avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: 1, recordsVisibility: 'private', role: 'user' });

/** The fixture implements the application's authorized seat boundary. No global truth is passed to the controller. */
export async function captureContext(createController: ControllerFactory, item: QualityCase) {
  const seat = item.observerSeat, bot = profile(seat);
  const entries: JournalEntry[] = [];
  function own(event: JournalEvent) {
    entries.push({ id: `reading-${entries.length + 1}`, seq: entries.length + 1, day: item.aliveSeats ? 2 : 0, phase: 'night',
      category: journalCategory(event), audience: { kind: 'seat', seat }, event });
  }
  if (seat === 3) own({ type: 'information.received', recipientSeat: seat, displayRole: 'investigator', channel: 'ability',
    actualMessage: { type: 'twoPlayersOneRole', players: [{ seat: 4 }, { seat: 5 }], role: 'poisoner' } });
  if (seat === 6) own({ type: 'information.received', recipientSeat: seat, displayRole: 'empath', channel: 'ability',
    actualMessage: { type: 'evilNeighborCount', count: item.ownReadingCount ?? 0 } });
  if (seat === 4 || seat === 8) own({ type: 'information.received', recipientSeat: seat, channel: 'ability',
    actualMessage: { type: 'evilRecognition', demon: { seat: 8 }, minions: [{ seat: 4 }] } });
  if (seat === 8) own({ type: 'information.received', recipientSeat: seat, channel: 'ability',
    actualMessage: { type: 'demonBluffs', bluffs: ['washerwoman', 'librarian', 'slayer'] } });
  const members = roles.map((_, index) => ({ accountId: `seat-${index + 1}`, displayName: `${index + 1}号`, seat: index + 1, joinedAt: 1 }));
  const eligibleSeats = members.map(row => row.seat).filter(value => !item.aliveSeats || item.aliveSeats.includes(value));
  // Match the room engine: clockwise after nominee 2, nominee last. Dead seats
  // in this synthetic final-three case have explicitly spent their death votes.
  const voteOrder = [...eligibleSeats.filter(value => value > 2), ...eligibleSeats.filter(value => value <= 2)];
  const snapshot: SnapshotDto = {
    serverTime: 1, room: { id: '123456', title: 'synthetic-eight', status: 'playing', hostId: 'seat-1', storyteller: { kind: 'ai' },
      seatCount: 8, memberLimit: 15, spectatorVisibility: 'public', members, version: 1, createdAt: 1, updatedAt: 1 },
    setup: { deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, seatCount: 8,
      script: { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15, roles: troubleBrewingCatalogue.map(row => row.id) },
      readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true, assignmentValid: true, canStart: false } },
    roles: [], game: { id: 'synthetic-game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: item.aliveSeats ? 3 : 1, dayStage: 'vote',
      players: members.map(row => ({ seat: row.seat, alive: !item.aliveSeats || item.aliveSeats.includes(row.seat),
        ...(item.aliveSeats && !item.aliveSeats.includes(row.seat) ? { deadVoteAvailable: false } : {}) })),
      self: { seat, role: roles[seat - 1]!, alignment: seat === 4 || seat === 8 ? 'evil' : 'good' },
      decisions: [], journalEpoch: 'synthetic-epoch', journalHead: entries.length,
      actions: seat === 4 ? [{ id: 'poison-night-one', actorSeat: 4, night: 1, roleId: 'poisoner', state: 'received', targets: [7], roleTargets: [] }] : [],
      verdict: null, executionResolved: false,
      pendingExecution: null, nominations: [], voting: { id: 'synthetic-vote', nominator: item.aliveSeats ? 7 : 3, nominee: 2, order: voteOrder,
        cursor: 0, deadline: 100000, threshold: Math.ceil((item.aliveSeats?.length ?? 8) / 2), ballots: [] } },
  };
  let chatListener: ((event: ChatEvent) => void) | undefined;
  let context: PlayerContext | undefined, question: PlayerQuestion | PlayerSpeechOpportunity | undefined;
  let enabled = false;
  let clock = 1;
  const application: Application = {
    snapshot: async actor => { if (actor.id !== bot.id) throw new Error('unauthorized fixture seat'); return snapshot; },
    request: async actor => { if (actor.id !== bot.id) throw new Error('unauthorized fixture seat'); return { entries, epoch: 'synthetic-epoch', head: entries.length, hasMore: false }; },
    subscribe: () => () => {}, subscribeFailures: () => () => {}, subscribeAccountEvents: () => () => {},
    subscribeChatEvents: listener => { chatListener = listener; return () => {}; }, resolveSession: async () => undefined,
  };
  // First tick initializes the controller's game epoch. Events then cross the normal delivery listener.
  const controller = createController({ application, roomId: snapshot.room.id, players: [bot], now: () => clock, random: () => 0,
    timing: { delaysMs: { opening: [0, 0], proactive: [0, 0], mentioned: [0, 0], reply: [0, 0], defense: [0, 0] },
      publicGapMs: [0, 0], publicCooldownMs: [0, 0], directCooldownMs: [0, 0], humanPauseMs: 0 },
    player: { speak: async (input, task) => { if (enabled && item.task === 'speak') { context = input; question = task; }
      return { gameId: input.gameId, playerId: bot.id, requestId: task.id, intent: { kind: 'silent' } }; },
      decide: async (input, task) => { if (enabled) { context = input; question = task; }
        return { gameId: input.gameId, playerId: bot.id, requestId: task.id,
          intent: task.kind === 'nominate' ? { kind: 'skip' } : { kind: 'vote', raised: false, useDeadVote: false } }; } } });
  try {
    // No vote before history delivery, so initialization cannot complete the question.
    const voting = snapshot.game!.voting;
    snapshot.game!.voting = null;
    await controller.tick();
    for (const [index, event] of [...item.publicEvents, ...item.ownEvents].entries()) {
      const direct = index >= item.publicEvents.length;
      chatListener?.({ roomId: snapshot.room.id, gameId: 'synthetic-game', channel: direct ? 'direct' : 'public', recipients: [bot.id],
        entry: { seq: index + 1, sender: { accountId: `seat-${event.seat}`, displayName: `${event.seat}号` },
          ...(direct ? { recipient: { accountId: bot.id, displayName: bot.displayName } } : {}), body: event.body, at: 1 } });
    }
    snapshot.game!.voting = item.task === 'vote' ? voting : null;
    snapshot.game!.dayStage = item.task === 'speak' ? 'chat' : item.task === 'nominate' ? 'nominations' : 'vote';
    snapshot.game!.phaseDeadline = 100000;
    // A real table gets time to read delivered testimony before another optional speaker.
    clock += 20000;
    enabled = true;
    for (let attempt = 0; attempt < 5 && !context; attempt++) await controller.tick();
    if (!context || !question) throw new Error('Controller did not build a decision context for ' + item.id);
    return { context, question };
  } finally { controller.dispose(); }
}
